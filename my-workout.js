const CARRY_WEIGHTS = [30, 20, 17.5, 15];

const MY_DEFAULTS = [
  ["Farmer's Walk", {carry: true}],
  ['Lat Pulldown', {sets: 3, target: '8–12'}],
  ['Chest Press', {sets: 3, target: '8–12'}],
  ['Open-Palm Dumbbell Curl', {sets: 2, target: '10–12', cue: 'Hold one dumbbell in both hands, palms open.'}],
];

function myWorkoutData() {
  if (!state.myWorkout || !Array.isArray(state.myWorkout.routine)) {
    state.myWorkout = {
      routine: MY_DEFAULTS.map(([name, spec]) => ({
        ...spec, exId: state.exercises.find(ex => normalizeName(ex.name).toLowerCase() === name.toLowerCase()).id,
      })),
      distance: 45,
      days: {},
    };
  }
  return state.myWorkout;
}

function myElement(tag, text = '', className = '') {
  const element = document.createElement(tag);
  element.textContent = text;
  element.className = className;
  return element;
}

function myButton(text, action, style = '') {
  const button = myElement('button', text, 'btn ' + style);
  button.type = 'button';
  button.onclick = action;
  return button;
}

function myNumber(label, min, step, initial = '') {
  const wrapper = myElement('label', label);
  const input = myElement('input', '', 'input');
  Object.assign(input, {type: 'number', min, step, value: initial, required: true});
  wrapper.append(input);
  return [wrapper, input];
}

function myUpdate(action) {
  action();
  saveState(state);
  renderMyWorkout();
}

let myClockInterval;

function renderMyWorkout() {
  clearInterval(myClockInterval);
  const card = document.getElementById('myWorkoutCard');
  const data = myWorkoutData();
  const day = data.days[currentDate] ?? {sets: {}, carry: {rounds: {}, remaining: 0, duration: 0}};
  const record = action => myUpdate(() => {
    data.days[currentDate] = day;
    action();
  });

  const title = myElement('div', 'My Workout', 'cardtitle');
  const add = myElement('select', '', 'input');
  add.setAttribute('aria-label', 'Choose an exercise from the library');
  add.add(new Option('Choose an exercise', ''));
  for (const exercise of activeExercises().filter(ex => !data.routine.some(row => row.exId === ex.id))) {
    add.add(new Option(exercise.name, exercise.id));
  }
  const addButton = myButton('Add to My Workout', () => {
    const ex = exById(add.value);
    if (!ex) return;
    const preset = MY_DEFAULTS.find(([name]) => name.toLowerCase() === ex.name.toLowerCase())?.[1];
    myUpdate(() => data.routine.push({...(preset ?? {sets: 3}), exId: ex.id}));
  });
  addButton.disabled = true;
  add.onchange = () => { addButton.disabled = !add.value; };
  const addRow = myElement('div', '', 'my-actions');
  addRow.append(add, addButton);
  const grid = myElement('div', '', 'my-grid');

  for (const entry of data.routine) {
    const exercise = exById(entry.exId);
    if (!exercise) continue;
    const section = myElement('section', '', 'my-exercise');
    const heading = myElement('div', '', 'cardhead');
    const remove = myButton('Remove', () => myUpdate(() => {
      data.routine = data.routine.filter(row => row.exId !== entry.exId);
    }));
    remove.setAttribute('aria-label', 'Remove ' + exercise.name + ' from My Workout');
    heading.append(myElement('h2', exercise.name), remove);
    section.append(heading);
    if (entry.carry) renderCarry(section, data, day, record);
    else renderMySets(section, entry, exercise, data, day, record);
    grid.append(section);
  }
  if (!grid.childElementCount) grid.append(myElement('p', 'Choose an exercise to start your routine.', 'muted'));
  card.replaceChildren(title, addRow, grid);
}

function previousMyDay(data, hasActivity) {
  const date = Object.keys(data.days).filter(date => date < currentDate && hasActivity(data.days[date])).sort().pop();
  return date ? [date, data.days[date]] : [];
}

function renderMySets(section, entry, exercise, data, day, record) {
  const unit = exercise.type === 'time' ? 'sec' : 'reps';
  const sets = day.sets[entry.exId] ?? [];
  const summary = entry.target ? ` · ${entry.target} ${unit} per set` : '';
  section.append(myElement('p', `${sets.length} / ${entry.sets} sets logged${summary}`, 'my-summary'));
  if (entry.cue) section.append(myElement('p', entry.cue, 'muted small'));

  const [date, previous] = previousMyDay(data, item => item.sets[entry.exId]?.length);
  const lastSets = previous?.sets[entry.exId] ?? [];
  const describe = set => `${set.amount} ${set.unit} @ ${set.weight} kg`;
  if (date) {
    section.append(myElement('p', `Previous (${date}) · ${lastSets.map(describe).join(' · ')}`, 'muted small'));
  }

  const form = myElement('form', '', 'my-actions');
  form.setAttribute('aria-label', 'Log set for ' + exercise.name);
  const [amountLabel, amount] = myNumber(unit === 'sec' ? 'Seconds' : 'Reps', 1, 1);
  const last = sets.at(-1) ?? lastSets.at(-1);
  const [weightLabel, weight] = myNumber('Weight (kg)', 0, 'any', last?.weight ?? '');
  const submit = myElement('button', 'Log set', 'btn accent');
  submit.type = 'submit';
  form.append(amountLabel, weightLabel, submit);
  form.onsubmit = event => {
    event.preventDefault();
    record(() => {
      sets.push({amount: amount.valueAsNumber, unit, weight: weight.valueAsNumber});
      day.sets[entry.exId] = sets;
    });
  };
  section.append(form);
  if (sets.length) {
    const list = myElement('ol', '', 'my-sets');
    sets.forEach(set => list.append(myElement('li', describe(set))));
    section.append(list, myButton('Undo last set', () => record(() => sets.pop())));
  }
}

function carryRemaining(carry) {
  return carry.endsAt ? Math.max(0, carry.endsAt - Date.now()) : carry.remaining;
}

function carryTotal(carry) {
  const rounds = Object.values(carry.rounds).flat();
  const metres = rounds.reduce((total, distance) => total + distance, 0);
  return `${rounds.length} ${rounds.length === 1 ? 'round' : 'rounds'} · ${Number(metres.toFixed(2))} m`;
}

function renderCarry(section, data, day, record) {
  const carry = day.carry;
  const time = myElement('div', '', 'my-clock');
  time.setAttribute('role', 'timer');
  const controls = myElement('div', '', 'my-actions');

  // Preserve in-progress timers from the old ten-minute version.
  if (carry.duration == null) {
    if (!carry.endsAt && carry.remaining === 600000) carry.remaining = 0;
    carry.duration = carry.remaining || carry.endsAt ? 600000 : 0;
  }
  const duration = carry.duration;
  const elapsed = () => (carry.elapsed ?? 0) + (carry.startedAt ? Math.max(0, Date.now() - carry.startedAt) : 0);
  const [minutesLabel, minutes] = myNumber('Minutes', 0, 1, Math.floor(duration / 60000));
  const [secondsLabel, seconds] = myNumber('Seconds', 0, 1, duration / 1000 % 60);
  minutes.max = 999;
  seconds.max = 59;
  minutes.required = seconds.required = false;
  const fresh = !carry.startedAt && !carry.elapsed && !carry.endsAt && carry.remaining === duration;
  if (fresh) {
    const fields = myElement('div', '', 'my-actions');
    fields.append(minutesLabel, secondsLabel);
    section.append(fields, myElement('p', 'Leave at 0:00 to count up. Set a time to count down.', 'muted small'));
  }
  const readDuration = () => ((minutes.valueAsNumber || 0) * 60 + (seconds.valueAsNumber || 0)) * 1000;
  const toggle = myButton('', () => {
    if (fresh) {
      if (!minutes.reportValidity() || !seconds.reportValidity()) return;

    }
    record(() => {
      if (fresh) carry.remaining = carry.duration = readDuration();
      if (!carry.duration) {
        if (carry.startedAt) {
          carry.elapsed = elapsed();
          delete carry.startedAt;
        } else carry.startedAt = Date.now();
      } else if (carry.endsAt) {
        carry.remaining = carryRemaining(carry);
        delete carry.endsAt;
      } else {

        carry.endsAt = Date.now() + carry.remaining;
      }
    });
  }, 'accent');
  const reset = myButton('Reset timer', () => record(() => {
    delete carry.endsAt;
    delete carry.startedAt;
    carry.elapsed = carry.duration = carry.remaining = 0;
  }));
  const updateClock = () => {
    const up = !fresh && !duration;
    const value = up ? Math.floor(elapsed()/1000) : Math.ceil((fresh ? readDuration() || 0 : carryRemaining(carry))/1000);
    const done = !up && !fresh && value === 0;
    time.textContent = Math.floor(value/60) + ':' + String(value%60).padStart(2,'0');
    toggle.textContent = done ? 'Time up' : carry.startedAt ? 'Stop' : carry.endsAt ? 'Pause' : fresh ? 'Start' : 'Resume';
    toggle.disabled = done;
    if (done) clearInterval(myClockInterval);
  };
  minutes.oninput = seconds.oninput = updateClock;
  minutes.onchange = seconds.onchange = () => {
    if (minutes.checkValidity() && seconds.checkValidity()) {
      data.days[currentDate] = day;
      carry.duration = carry.remaining = readDuration();
      saveState(state);
    }
  };
  if (carry.startedAt || (carry.endsAt && carryRemaining(carry) > 0)) myClockInterval = setInterval(updateClock, 200);
  updateClock();
  controls.append(toggle, reset);

  const distanceForm = myElement('form', '', 'my-actions');
  const [distanceLabel, distance] = myNumber('Metres per round', 0.01, 0.01, data.distance);
  const save = myElement('button', 'Save distance', 'btn');
  save.type = 'submit';
  distanceForm.append(distanceLabel, save);
  distanceForm.onsubmit = event => {
    event.preventDefault();
    myUpdate(() => { data.distance = distance.valueAsNumber; });
  };
  section.append(time, controls, distanceForm, myElement('p', carryTotal(carry), 'my-summary'));


  const weights = data.carryWeights ?? [...new Set([...CARRY_WEIGHTS, ...(data.customWeights ?? [])])];
  const hidden = Object.keys(carry.rounds).filter(w => carry.rounds[w].length && !weights.includes(Number(w)));
  if (hidden.length) section.append(myElement('p', 'Included in total: ' + hidden.map(w => w + ' kg × ' + carry.rounds[w].length).join(' · ') + '. Add the weight again to edit.', 'muted small'));
  const weightForm = myElement('form', '', 'my-actions');
  const [label, input] = myNumber('Kg per hand', 0.01, 'any');
  input.inputMode = 'decimal';
  input.placeholder = '12.5';
  const submit = myElement('button', '+ Add weight', 'btn');
  submit.type = 'submit';
  weightForm.append(label, submit);
  weightForm.onsubmit = event => {
    event.preventDefault();
    const kg = input.valueAsNumber;
    if (weights.includes(kg)) return alert('This weight already has a counter.');
    myUpdate(() => { data.carryWeights = [...weights, kg].sort((a,b) => b-a); });
  };
  section.append(weightForm);
  if (weights.length) {
    const manage = myElement('details');
    manage.append(myElement('summary', 'Remove weights'));
    const options = myElement('div', '', 'my-actions');
    for (const kg of weights) {
      options.append(myButton('Remove ' + kg + ' kg', () => myUpdate(() => {
        data.carryWeights = weights.filter(w => w !== kg);
      })));
    }
    manage.append(myElement('p', 'Logged rounds stay in your totals and history.', 'muted small'), options);
    section.append(manage);
  }
  for (const weight of weights) {
    const row = myElement('div', '', 'my-counter');
    const rounds = carry.rounds[weight] ?? [];
    const add = myButton('+', () => record(() => {
      rounds.push(data.distance);
      carry.rounds[weight] = rounds;
    }), 'accent');
    const undo = myButton('−', () => record(() => rounds.pop()));
    add.setAttribute('aria-label', `Add round at ${weight} kg per hand`);
    undo.setAttribute('aria-label', `Undo round at ${weight} kg per hand`);
    undo.disabled = !rounds.length;
    row.append(myElement('span', `${weight} kg per hand`), undo, myElement('output', rounds.length), add);
    section.append(row);
  }
  const [date, previous] = previousMyDay(data, item => Object.values(item.carry.rounds).some(rounds => rounds.length));
  if (date) {
    const counts = Object.keys(previous.carry.rounds).map(Number).sort((a,b) => b-a).filter(weight => previous.carry.rounds[weight]?.length)
      .map(weight => `${weight} kg × ${previous.carry.rounds[weight].length}`);
    section.append(myElement('p', `Previous (${date}) · ${carryTotal(previous.carry)} · ${counts.join(' · ')}`, 'muted small'));
  }
}
