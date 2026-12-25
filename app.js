// Shared by every page: station and OS pickers, copy buttons, flag check.
// ?ip=192.168.0.135 overrides the station IP for testing at home.
const STATION_IPS = { 1: "192.168.1.21", 2: "192.168.1.22" };
const CHALLENGES = ["recon", "read", "write"];

let state = { station: "", os: "", ip: "", solved: {}, start: 0, end: 0 };
try { Object.assign(state, JSON.parse(localStorage.getItem("htp") || "{}")); } catch (e) { /* storage blocked */ }
function save() {
  try { localStorage.setItem("htp", JSON.stringify(state)); } catch (e) { /* storage blocked */ }
}

function guessOs() {
  const ua = navigator.userAgent;
  if (/Windows/.test(ua)) return "windows";
  if (/Mac OS X/.test(ua) && !/iPhone|iPad/.test(ua)) return "macos";
  if (/Linux/.test(ua) && !/Android/.test(ua)) return "linux";
  return "windows";  // on a phone: they can switch
}

// Digits and dots only: this text ends up in commands people paste.
const askedIp = new URLSearchParams(location.search).get("ip");
if (askedIp !== null) state.ip = /^\d{1,3}(\.\d{1,3}){3}$/.test(askedIp) ? askedIp : "";
if (!state.os) state.os = guessOs();

function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
  const box = document.createElement("textarea");  // plain HTTP on the booth laptop
  box.value = text;
  box.style.position = "fixed";
  box.style.opacity = "0";
  document.body.append(box);
  box.select();
  const ok = document.execCommand("copy");
  box.remove();
  return ok ? Promise.resolve() : Promise.reject();
}

function buildHud() {
  const header = document.querySelector("header");
  if (!header || header.querySelector(".hud")) return;
  const hud = document.createElement("div");
  hud.className = "hud";
  hud.innerHTML = '<span class="unit-tag">Unit 01 \u00b7 Water Treatment</span>'
    + '<span class="indics" aria-hidden="true"><span class="indic ok">SYS</span><span class="indic ok">NET</span><span class="indic warn">LINK</span></span>'
    + '<span class="obj" id="hud-obj" aria-label="Objectives complete">OBJ <b id="hud-count">0/3</b><span class="lamps" aria-hidden="true"><i></i><i></i><i></i></span></span>';
  header.append(hud);
}
function updateHud() {
  const count = document.getElementById("hud-count");
  if (!count) return;
  const solved = state.solved[state.station] || {};
  const done = CHALLENGES.filter((n) => solved[n]).length;
  count.textContent = done + "/3";
  document.querySelectorAll("#hud-obj .lamps i").forEach((lamp, i) => { lamp.className = i < done ? "on" : ""; });
}

function render() {
  const ip = state.station ? state.ip || STATION_IPS[state.station] : "";
  document.querySelectorAll("[data-os]").forEach((el) => { el.hidden = !el.dataset.os.split(" ").includes(state.os); });
  document.querySelectorAll("[data-pick]").forEach((b) => {
    b.setAttribute("aria-pressed", String(state[b.dataset.pick] === b.dataset.value));
  });
  document.querySelectorAll("[data-cmd]").forEach((el) => {
    el.querySelector("code").textContent = el.dataset.cmd
      .replace(/\{ip\}/g, ip || "<STATION_IP>")
      .replace(/\{py\}/g, state.os === "windows" ? "python" : "python3");
  });
  document.querySelectorAll(".need-station").forEach((el) => { el.hidden = !!ip; });
  document.querySelectorAll(".station-ip").forEach((el) => { el.textContent = ip || "pick a station first"; });
  renderChallenges();
  updateHud();
}

const solvedHere = () => state.solved[state.station] || {};

function renderChallenges() {
  const finish = document.getElementById("finish");
  if (!finish) return;
  const solved = solvedHere();
  const PILL = { complete: "Complete", locked: "Locked", active: "Active", ready: "Ready" };
  for (const name of CHALLENGES) {
    const card = document.getElementById(name);
    card.classList.toggle("solved", !!solved[name]);
    if (solved[name]) document.querySelector(`#${name} .result`).textContent = "Correct.";
    let pill = card.querySelector(".pill");
    if (!pill) {
      pill = document.createElement("span");
      card.querySelector("h2").append(" ", pill);
    }
    const status = solved[name] ? "complete" : !state.station ? "locked" : state.start ? "active" : "ready";
    pill.className = "pill " + status;
    pill.textContent = PILL[status];
  }
  document.getElementById("start-run").hidden = !!state.start;
  document.getElementById("run-note").hidden = !state.start;
  finish.hidden = !CHALLENGES.every((name) => solved[name]);
  if (!finish.hidden) {
    const s = Math.round((state.end - state.start) / 1000);
    document.getElementById("finish-time").textContent = state.start && state.end
      ? `Your time: ${Math.floor(s / 60)} min ${s % 60} s` : "You solved all three challenges.";
  }
}

function checkFlag(name, form) {
  const result = form.querySelector(".result");
  const answer = form.querySelector("input").value.trim();
  const entry = typeof FLAGS === "undefined" ? null : FLAGS[state.station];
  if (!state.station) result.textContent = "Pick your station at the top first.";
  else if (!answer) result.textContent = "Type your answer first.";
  else if (!entry) result.textContent = "This station's answers are not loaded yet. Ask a volunteer.";
  else if (sha256(`${entry.salt}:${answer}`) !== entry[name]) {
    result.textContent = "Not that one. Check the spelling, and that the right station is picked.";
  } else {
    state.solved[state.station] = { ...solvedHere(), [name]: true };
    if (CHALLENGES.every((n) => solvedHere()[n]) && !state.end) state.end = Date.now();
    save();
    render();
    const finish = document.getElementById("finish");
    if (!finish.hidden) finish.scrollIntoView();
  }
}

// Turns mbpoll or plant.py register output, or bare numbers, into text.
function decodeRegisters(text) {
  const values = text.match(/\b0x[0-9a-f]{1,4}\b/gi)  // if there is any hex, ignore the rest
    || text.replace(/\[\d+\]:?/g, " ").replace(/\(-?\d+\)/g, " ").match(/\b\d{1,5}\b/g) || [];
  return values.map(Number).filter((v) => v <= 65535)
    .map((v) => [v >> 8, v & 255].map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : b ? "." : "")).join(""))
    .join("");
}

document.addEventListener("DOMContentLoaded", () => {
  buildHud();
  document.querySelectorAll("[data-pick]").forEach((b) => b.addEventListener("click", () => {
    if (b.dataset.pick === "station" && state.station !== b.dataset.value) {
      state.start = state.end = 0;
      document.querySelectorAll(".result").forEach((r) => { r.textContent = ""; });
    }
    state[b.dataset.pick] = b.dataset.value;
    save();
    render();
  }));
  document.querySelectorAll("[data-cmd]").forEach((el) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Copy";
    button.addEventListener("click", () => {
      copyText(el.querySelector("code").textContent)
        .then(() => { button.textContent = "Copied"; }, () => { button.textContent = "Select it"; })
        .then(() => setTimeout(() => { button.textContent = "Copy"; }, 1500));
    });
    el.append(button);
  });
  document.querySelectorAll("form[data-flag]").forEach((form) => form.addEventListener("submit", (e) => {
    e.preventDefault();
    checkFlag(form.dataset.flag, form);
  }));
  const on = (id, event, fn) => { const el = document.getElementById(id); if (el) el.addEventListener(event, fn); };
  on("start-run", "click", () => { state.start = Date.now(); state.end = 0; save(); render(); });
  on("start-over", "click", () => {
    Object.assign(state, { solved: {}, start: 0, end: 0 });
    save();
    document.querySelectorAll("form[data-flag]").forEach((f) => { f.reset(); f.querySelector(".result").textContent = ""; });
    render();
  });
  on("decode-in", "input", (e) => { document.getElementById("decode-out").textContent = decodeRegisters(e.target.value) || "nothing yet"; });
  save();
  render();
});
