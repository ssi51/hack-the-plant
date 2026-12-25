// Water tank simulation for the Modbus page. Same rules as the firmware's
// updatePlant(), but it runs only in this browser and never contacts a station.
const TANK_MAX = 65000;

class Plant {
  constructor() { this.reset(); }
  reset() {
    // alarm latches on overflow and clears only here, like the station staying
    // compromised until its 3-second reset.
    Object.assign(this, { level: 30000, hi: 58500, lo: 10000, running: true, trip: "",
      valve: true, auto: true, load: 0, flow: 0, drain: 0, alarm: false });
  }
  stopMotor(trip) {
    this.running = false;
    this.load = this.flow = 0;
    this.valve = false;
    if (trip) this.trip = trip;
  }
  start() {
    if (this.running) return;
    this.running = true;
    this.trip = "";
    this.valve = true;
  }
  stop() {
    if (this.running) this.stopMotor("");
    else { this.trip = ""; this.auto = false; }
  }
  tick() {  // one 10 ms firmware step
    const rnd = (n) => Math.floor(Math.random() * n);
    if (this.running) {
      this.load = 60 + rnd(4) * 10;
      this.flow = this.load / 10;
      this.level += this.flow;
      if (!this.valve) this.stopMotor("valve closed while the pump was running");
      else if (this.level >= TANK_MAX) { this.level = TANK_MAX; this.alarm = true; this.stopMotor("tank overflowed"); }
      else if (this.auto && this.level >= this.hi) this.stopMotor("");
    } else if (this.auto && !this.trip && this.level <= this.lo) {
      this.start();
    }
    this.drain = this.level > 6 ? rnd(6) : 0;
    this.level -= this.drain;
  }
}

// The registers the plant exposes over Modbus. One source of truth for the
// live panel and the practice console. Flags are deliberately NOT here: the
// practice tank models the process only, so no secret can leak from it.
Plant.MAP = [
  { table: "coil", addr: 100, name: "mot_start", rw: true, get: () => 0, set: (p, v) => { if (v) p.start(); } },
  { table: "coil", addr: 110, name: "mot_stop", rw: true, get: () => 0, set: (p, v) => { if (v) p.stop(); } },
  { table: "coil", addr: 120, name: "valve_open", rw: true, get: (p) => +p.valve, set: (p, v) => { p.valve = !!v; } },
  { table: "coil", addr: 130, name: "mode_auto", rw: true, get: (p) => +p.auto, set: (p, v) => { p.auto = !!v; } },
  { table: "discrete", addr: 100, name: "pump_running", rw: false, get: (p) => +p.running },
  { table: "discrete", addr: 110, name: "pump_tripped", rw: false, get: (p) => +!!p.trip },
  { table: "input", addr: 100, name: "pump_load", rw: false, get: (p) => p.load },
  { table: "input", addr: 110, name: "flow", rw: false, get: (p) => p.flow },
  { table: "input", addr: 120, name: "tank_level", rw: false, get: (p) => Math.round(p.level) },
  { table: "input", addr: 130, name: "tank_drain", rw: false, get: (p) => p.drain },
  { table: "holding", addr: 100, name: "pump_off_level", rw: true, get: (p) => p.hi, set: (p, v) => { p.hi = v; } },
  { table: "holding", addr: 110, name: "pump_on_level", rw: true, get: (p) => p.lo, set: (p, v) => { p.lo = v; } },
];

if (typeof module !== "undefined") module.exports = Plant;

if (typeof document !== "undefined") document.addEventListener("DOMContentLoaded", () => {
  const root = document.getElementById("tank");
  if (!root) return;
  const $ = (id) => document.getElementById("t-" + id);
  const plant = new Plant();
  const SPEED = 4, TOP = 50, HEIGHT = 200;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const yOf = (level) => TOP + HEIGHT * (1 - Math.min(level, TANK_MAX) / TANK_MAX);
  const wrote = (text) => { $("write").textContent = "You wrote: " + text; };

  for (const [id, key, addr] of [["hi", "hi", 100], ["lo", "lo", 110]]) {
    $(id).addEventListener("input", (e) => {
      plant[key] = Number(e.target.value);
      wrote(`holding register ${addr} = ${plant[key]}`);
      draw(0);
    });
  }
  const buttons = {
    start: () => { plant.start(); wrote("coil 100 = 1 (start pump)"); },
    stop: () => { plant.stop(); wrote("coil 110 = 1 (stop pump)"); },
    valve: () => { plant.valve = !plant.valve; wrote(`coil 120 = ${+plant.valve} (${plant.valve ? "open" : "close"} valve)`); },
    auto: () => { plant.auto = !plant.auto; wrote(`coil 130 = ${+plant.auto} (${plant.auto ? "auto" : "manual"})`); },
    reset: () => {
      plant.reset();
      $("hi").value = plant.hi;
      $("lo").value = plant.lo;
      $("write").textContent = "Simulation reset.";
    },
  };
  for (const id in buttons) $(id).addEventListener("click", () => { buttons[id](); draw(0); });

  // ---------- Live register panel ----------
  const TABLE_LABEL = { coil: "Coil", discrete: "Discrete input", input: "Input register", holding: "Holding register" };
  const panel = $("registers");
  if (panel) {
    let html = "<table><tr><th>Table</th><th>Addr</th><th>Name</th><th>Value</th><th>Access</th></tr>";
    for (const r of Plant.MAP) {
      html += `<tr><td>${TABLE_LABEL[r.table]}</td><td class="num">${r.addr}</td><td>${r.name}</td>`
        + `<td class="num" id="reg-${r.table}-${r.addr}"></td><td>${r.rw ? "read/write" : "read-only"}</td></tr>`;
    }
    panel.innerHTML = html + "</table>";
  }
  function updatePanel() {
    if (!panel) return;
    for (const r of Plant.MAP) {
      const cell = document.getElementById(`reg-${r.table}-${r.addr}`);
      const value = String(r.get(plant));
      if (cell && cell.textContent !== value) cell.textContent = value;
    }
  }

  // ---------- Practice console ----------
  const findReg = (table, addr) => Plant.MAP.find((r) => r.table === table && r.addr === addr);
  const logEl = $("log");
  function log(text, kind) {
    if (!logEl) return;
    const line = document.createElement("div");
    line.className = "log-line " + (kind || "");
    line.textContent = text;
    logEl.append(line);
    while (logEl.children.length > 40) logEl.firstChild.remove();
    logEl.scrollTop = logEl.scrollHeight;
  }

  function runCommand(raw) {
    const echo = raw.trim();
    if (!echo) return;
    log("> " + echo, "cmd");
    let t = echo.toLowerCase().split(/\s+/).filter(Boolean);
    // Accept a pasted full command: drop a leading python/plant.py and an IP.
    while (t.length && /^(python3?|\.?\/?plant\.py)$/.test(t[0])) t.shift();
    if (t.length && /^\d{1,3}(\.\d{1,3}){3}$/.test(t[0])) t.shift();
    const [cmd, table, addrRaw, valRaw] = t;

    if (!cmd) return;
    if (cmd === "scan") return log("scan looks for a service on a real station. The practice tank has no network to scan.", "note");
    if (cmd !== "read" && cmd !== "write") return log(`Unknown command "${cmd}". Use read or write.`, "err");
    if (!(table in TABLE_LABEL)) return log("Table must be coil, discrete, input or holding.", "err");
    const addr = Number(addrRaw);
    if (!Number.isInteger(addr) || addr < 0 || addr > 65535) return log("Address must be a whole number from 0 to 65535.", "err");

    if (cmd === "read") {
      const count = valRaw === undefined ? 1 : Number(valRaw);
      if (!Number.isInteger(count) || count < 1 || count > 125) return log("Count must be a whole number from 1 to 125.", "err");
      let shown = 0;
      for (let i = 0; i < count; i++) {
        const reg = findReg(table, addr + i);
        if (reg) { log(`${table} ${addr + i} = ${reg.get(plant)}`, "ok"); shown++; }
      }
      if (!shown) log(`${table} ${addr} is not part of the practice tank, which models the process only. Read it on your real station.`, "note");
      return;
    }

    // write
    if (table === "discrete" || table === "input") return log(`${table} values are read-only.`, "err");
    let value;
    if (table === "coil") {
      if (!["0", "1", "on", "off"].includes(valRaw)) return log("A coil is 1/0 or on/off.", "err");
      value = valRaw === "1" || valRaw === "on" ? 1 : 0;
    } else {
      value = Number(valRaw);
      if (!Number.isInteger(value) || value < 0 || value > 65535) return log("A register holds a whole number from 0 to 65535.", "err");
    }
    const reg = findReg(table, addr);
    if (!reg) return log(`${table} ${addr} is not part of the practice tank, which models the process only. Write it on your real station.`, "note");
    if (!reg.rw) return log(`${table} ${addr} is read-only.`, "err");
    reg.set(plant, value);
    log(`Wrote ${valRaw} to ${table} ${addr}`, "ok");
    wrote(`${table} ${addr} = ${value}`);
    draw(0);
  }

  const form = $("console-form");
  if (form) {
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const input = $("console");
      runCommand(input.value);
      input.value = "";
      input.focus();
    });
    document.querySelectorAll("#console [data-ex]").forEach((b) => b.addEventListener("click", () => {
      $("console").value = b.dataset.ex;
      runCommand(b.dataset.ex);
    }));
    log("Practice console ready. Type a command or tap an example.", "note");
  }

  const setText = (id, text) => { if ($(id).textContent !== String(text)) $(id).textContent = text; };
  function draw(now) {
    const y = yOf(plant.level);
    let wave = `M150 ${y}`;
    for (let x = 150; x <= 310; x += 8) {
      const ripple = still || !plant.running ? 0 : Math.sin(x / 14 + now / 260) * 2;
      wave += ` L${x} ${Math.max(TOP, y + ripple).toFixed(1)}`;
    }
    $("water").setAttribute("d", `${wave} L310 ${TOP + HEIGHT} L150 ${TOP + HEIGHT} Z`);
    for (const id of ["hi", "lo"]) $(id + "-line").setAttribute("transform", `translate(0 ${yOf(plant[id])})`);
    root.classList.toggle("running", plant.running);
    root.classList.toggle("open", plant.valve);
    root.classList.toggle("tripped", !!plant.trip);
    root.classList.toggle("alarm", plant.alarm);
    setText("hi-value", plant.hi);
    setText("lo-value", plant.lo);
    setText("valve", plant.valve ? "Close valve" : "Open valve");
    setText("auto", plant.auto ? "Switch to manual" : "Switch to auto");
    setText("state", plant.alarm ? "ALARM: you overflowed the tank. On a real station this sets off the light and buzzer. Press Reset simulation."
      : plant.trip ? `Pump tripped: ${plant.trip}. Press Start pump.`
      : plant.running ? "Pump running, tank filling." : "Pump stopped, tank draining.");
    updatePanel();
  }
  let last = 0, owed = 0;
  requestAnimationFrame(function frame(now) {
    owed += Math.min(now - last, 100) * SPEED / 10;  // capped, so a hidden tab does not jump
    last = now;
    for (; owed >= 1; owed--) plant.tick();
    draw(now);
    requestAnimationFrame(frame);
  });
});
