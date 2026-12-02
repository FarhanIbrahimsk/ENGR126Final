// Live Set page: run a set with real tracking and save it when it ends.
// Add ?mock to the URL for fake reps with no camera, e.g. http://localhost:5173/?mock#/live
import { startTracking, drawSkeleton } from "../../brain/index.js";
import { saveSet } from "../storage/db.js";
import { FLAG_LABELS, escapeHtml, liftInfo } from "../components/setDetails.js";
import { createVoice, phraseFor, TRACKING_LOST_PHRASE } from "../audio/voice.js";
import { createWakeLock } from "../wakeLock.js";

const useMock = new URLSearchParams(location.search).has("mock");
const BANNER_SECONDS = 4;
const TRACKING_LOST_MS = 1500; // no pose for this long while a set is running
const AUTO_STOP_MS = 10000; // nobody in frame this long ends the set, e.g. you walked away
const COUNTDOWN_SECONDS = 5; // time to walk back from the phone; reps that start before "Go" are ignored
const SETTINGS_KEY = "liveSetSettings"; // last exercise and weight, so they don't need retyping
// What the HUD shows for each counter phase during pushups.
const PUSHUP_PHASES = { away: "Get in position", setup: "Straighten arms", standing: "top" };

// Storage can be blocked, for example in some private browsing modes; then nothing is remembered.
function loadSettings() {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS_KEY)) ?? {};
  } catch {
    return {};
  }
}

function saveSettings(settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Just not remembered.
  }
}

const isSuccessful = (rep) => !rep.ruleFlags.length && rep.classifier?.label !== "bad";

function repItem(rep) {
  const flagged = !isSuccessful(rep);
  const tags = rep.ruleFlags.map((f) => FLAG_LABELS[f] ?? f);
  if (rep.classifier) tags.push(`Model: ${rep.classifier.label} ${Math.round(rep.classifier.confidence * 100)}%`);
  const info = liftInfo(rep.lift);
  const stats = `${info.angle} ${rep[info.angleKey]}° · ${info.tilt} ${rep[info.tiltKey]}° · ${(rep.durationMs / 1000).toFixed(1)}s`;
  const li = document.createElement("li");
  li.className = flagged ? "rep-item flagged" : "rep-item";
  li.innerHTML = `
    <span class="rep-num">${String(rep.rep).padStart(2, "0")}</span>
    <span class="rep-stats">${stats}</span>
    <span class="rep-tags">${tags.length ? tags.map((t) => `<span class="chip bad">${escapeHtml(t)}</span>`).join("") : `<span class="chip good">Clean</span>`}</span>`;
  return li;
}

function bannerFor(rep) {
  const faults = rep.ruleFlags.map((f) => FLAG_LABELS[f] ?? f);
  if (rep.classifier?.label === "bad") faults.push("Model flags form");
  return faults.length
    ? { kind: "bad", text: `Rep ${rep.rep}: ${faults.join(", ")}` }
    : { kind: "good", text: `Rep ${rep.rep}: Clean` };
}

export function renderLiveSet(page) {
  page.innerHTML = `
    <h1 class="sr-only">Live Set</h1>
    <div class="stage viewfinder">
      <video id="video" autoplay playsinline muted></video>
      <canvas id="overlay"></canvas>
      <div class="hud-counter" aria-live="polite">
        <span class="hud-label">Successful<br /><span id="attempts">of 0</span></span>
        <strong id="count" class="num">0</strong>
      </div>
      <div class="hud-phase" id="phase">Idle</div>
      <div class="hud-countdown num" id="countdown" aria-live="assertive" hidden></div>
      <button id="sound" type="button" class="hud-sound"></button>
    </div>

    <div class="telemetry" aria-label="Live angles">
      <div class="tile"><span id="angle-label" class="tile-label">Knee</span><span id="angle" class="tile-value num">--</span></div>
      <div class="tile"><span id="tilt-label" class="tile-label">Lean</span><span id="tilt" class="tile-value num">--</span></div>
    </div>

    <ol id="reps" class="rep-list"></ol>

    <div class="dock">
      <div id="banner" class="banner" role="status" hidden></div>
      <p id="status" role="status" class="dock-status"></p>
      <div class="action-bar">
        <label class="lift-field">
          <span>Exercise</span>
          <select id="lift"><option value="squat">Squat</option><option value="pushup">Pushup</option></select>
        </label>
        <label class="weight-field">
          <span>Weight (lb)</span>
          <input id="weight" type="number" min="0" step="any" inputmode="decimal" required />
        </label>
        <button id="toggle" type="button" class="primary">Start set</button>
      </div>
    </div>
  `;

  const $ = (selector) => page.querySelector(selector);
  const video = $("#video");
  const canvas = $("#overlay");
  const weight = $("#weight");
  const liftSelect = $("#lift");
  const button = $("#toggle");
  const count = $("#count");
  const attempts = $("#attempts");
  const status = $("#status");
  const list = $("#reps");
  const banner = $("#banner");
  const phase = $("#phase");
  const angle = $("#angle");
  const tilt = $("#tilt");
  const sound = $("#sound");
  const countdown = $("#countdown");
  const voice = createVoice();
  const wakeLock = createWakeLock();

  let stopTracking = null;
  let currentSet = null;
  let leftPage = false;
  let lastFrameAt = 0;
  let bannerTimer = null;
  let lostTimer = null;
  let trackingLost = false;
  let countdownTimer = null;
  let countingFrom = Infinity; // reps that started before this time (ms since epoch) are ignored

  const showBanner = (kind, text, seconds = BANNER_SECONDS) => {
    clearTimeout(bannerTimer);
    banner.className = `banner ${kind}`;
    banner.textContent = text;
    banner.hidden = false;
    if (seconds) bannerTimer = setTimeout(() => (banner.hidden = true), seconds * 1000);
  };

  const degrees = (value) => (value == null ? "--" : `${Math.round(value)}°`);

  // Pushups are bodyweight, so the weight field only applies to squats.
  const showLift = () => {
    const info = liftInfo(liftSelect.value);
    $("#angle-label").textContent = info.angle;
    $("#tilt-label").textContent = info.tilt;
    $(".weight-field").hidden = liftSelect.value === "pushup";
  };

  const saved = loadSettings();
  if (["squat", "pushup"].includes(saved.lift)) liftSelect.value = saved.lift;
  if (saved.weight) weight.value = saved.weight;
  showLift();

  const showSound = () => {
    sound.textContent = voice.isEnabled() ? "Voice on" : "Voice off";
    sound.setAttribute("aria-pressed", String(voice.isEnabled()));
  };
  sound.hidden = !voice.supported;
  showSound();
  sound.onclick = () => {
    voice.setEnabled(!voice.isEnabled());
    showSound();
    voice.say("Voice on"); // silent when just turned off
  };

  const resetReadout = () => {
    angle.textContent = "--";
    tilt.textContent = "--";
    phase.textContent = "Idle";
    canvas.getContext("2d").clearRect(0, 0, canvas.width, canvas.height);
  };

  const onFrame = (frame) => {
    lastFrameAt = performance.now();
    if (trackingLost) {
      trackingLost = false;
      banner.hidden = true;
    }
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    drawSkeleton(canvas, frame.landmarks);
    const pushup = liftSelect.value === "pushup"; // locked while a set runs
    angle.textContent = degrees(pushup ? frame.elbowAngle : frame.kneeAngle);
    tilt.textContent = degrees(pushup ? frame.bodyBend : frame.torsoLean);
    // Says why a pushup isn't counting yet; "standing" reads oddly for a pushup, so it's "top".
    phase.textContent = (pushup && PUSHUP_PHASES[frame.phase]) || frame.phase;
  };

  // Watches for the lifter leaving the frame: a warning first, then the set ends on its own.
  const watchTracking = () => {
    lastFrameAt = performance.now();
    if (useMock) return;
    lostTimer = setInterval(() => {
      const missingFor = performance.now() - lastFrameAt;
      if (missingFor > AUTO_STOP_MS) {
        finishSet({ auto: true });
      } else if (missingFor > TRACKING_LOST_MS && !trackingLost) {
        trackingLost = true;
        showBanner("bad", "Tracking lost: re-enter camera frame", 0);
        voice.say(TRACKING_LOST_PHRASE);
      }
    }, 500);
  };

  // Follows the clock rather than counting ticks: the pose model's first frames can freeze the page
  // for a moment, and then a number is skipped instead of "Go" coming late.
  const startCountdown = () => {
    const endsAt = Date.now() + COUNTDOWN_SECONDS * 1000;
    let shown = null;
    const tick = () => {
      const left = Math.ceil((endsAt - Date.now()) / 1000);
      if (left > 0) {
        if (left !== shown) {
          shown = left;
          countdown.textContent = left;
          countdown.hidden = false;
          voice.say(String(left));
        }
        return;
      }
      stopCountdown();
      countingFrom = Date.now();
      voice.say("Go");
      watchTracking();
    };
    tick();
    countdownTimer = setInterval(tick, 100);
  };

  const stopCountdown = () => {
    clearInterval(countdownTimer);
    countdownTimer = null;
    countdown.hidden = true;
  };

  const startSet = async () => {
    const lift = liftSelect.value;
    if (lift === "squat" && !weight.reportValidity()) return;
    const weightLbs = lift === "squat" ? Number(weight.value) : 0;
    const set = { id: new Date().toISOString(), lift, weightLbs, reps: [] };
    // The weight field is only hidden for pushups, so it still holds the last squat weight.
    saveSettings({ lift, weight: weight.value });

    // Phones only allow speech that starts from a tap, so speak before anything async.
    voice.say("Starting");

    button.disabled = true;
    weight.disabled = true;
    liftSelect.disabled = true;
    status.textContent = "Starting tracker...";
    list.innerHTML = "";
    count.textContent = "0";
    attempts.textContent = "of 0";
    banner.hidden = true;

    countingFrom = Infinity; // nothing counts until the countdown ends
    const onRep = (incoming) => {
      // Walking back from the phone can look like a rep, so only reps started after "Go" count.
      if (!(incoming.startTime >= countingFrom)) return;
      const rep = { ...incoming, rep: set.reps.length + 1 };
      set.reps.push(rep);
      const successCount = set.reps.filter(isSuccessful).length;
      count.textContent = successCount;
      attempts.textContent = `of ${set.reps.length}`;
      list.prepend(repItem(rep));
      const { kind, text } = bannerFor(rep);
      showBanner(kind, text);
      voice.say(phraseFor(rep, successCount));
    };

    try {
      const stop = await startTracking(video, { lift: set.lift, mock: useMock, onFrame, onRep });
      if (leftPage) {
        stop(); // Left while the model was loading; don't keep the camera on.
        return;
      }
      stopTracking = stop;
      currentSet = set;
      button.textContent = "Stop set";
      button.classList.remove("primary");
      button.classList.add("stop");
      status.textContent = "";
      wakeLock.hold();
      startCountdown();
    } catch (err) {
      console.error(err);
      status.textContent = `Tracker failed to start: ${err.message}`;
      voice.say("Tracker failed to start");
      weight.disabled = false;
      liftSelect.disabled = false;
    }
    button.disabled = false;
  };

  const finishSet = async ({ auto = false } = {}) => {
    const set = currentSet;
    if (!set) return;
    stopTracking();
    stopTracking = null;
    currentSet = null;
    voice.stop();
    wakeLock.release();
    stopCountdown();
    clearInterval(lostTimer);
    clearTimeout(bannerTimer);
    trackingLost = false;
    banner.hidden = true;

    button.textContent = "Start set";
    button.classList.remove("stop");
    button.classList.add("primary");
    weight.disabled = false;
    liftSelect.disabled = false;
    resetReadout();

    const why = auto ? "Stopped: nobody in frame for 10 seconds. " : "";
    if (!set.reps.length) {
      status.textContent = `${why}No reps counted. Set not saved.`;
      if (auto) voice.say("Set stopped");
      return;
    }
    try {
      await saveSet(set);
      const weightText = set.weightLbs ? `${set.weightLbs} lb` : "bodyweight";
      status.textContent = `${why}Saved: ${set.reps.filter(isSuccessful).length} of ${set.reps.length} reps successful, ${weightText}.`;
      if (auto) voice.say("Set saved"); // you're away from the phone, so say it out loud
    } catch (err) {
      console.error(err);
      status.textContent = `Save failed: ${err.message}`;
    }
  };

  liftSelect.onchange = () => {
    showLift();
    list.innerHTML = "";
    count.textContent = "0";
    attempts.textContent = "of 0";
    status.textContent = "";
    banner.hidden = true;
  };

  button.onclick = () => (currentSet ? finishSet() : startSet());

  return () => {
    leftPage = true;
    voice.stop();
    wakeLock.release();
    stopCountdown();
    clearInterval(lostTimer);
    clearTimeout(bannerTimer);
    if (currentSet) finishSet();
  };
}
