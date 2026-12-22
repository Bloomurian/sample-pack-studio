// Sample Pack Studio (Max for Live) — Live side v1.0. Classic [js] (ES5) so it runs on Live 12.0+.
// Reads tracks/clips through the Live API, bounces the ticked tracks in real time into
// ~/Music/Sample Pack Studio/_bounces via [sfrecord~], then hands a JSON manifest to the node engine.
// It changes nothing in the Set except, during a bounce, this device's own track input/monitoring
// and the transport/loop, which are put back afterwards.
autowatch = 1;
inlets = 1;
outlets = 3; // 0: jweb UI, 1: node engine, 2: sfrecord~

var TAIL_BEATS = 8; // record 2 bars past the last event for reverb/delay tails
var ready = false, pendingScan = false;
var BOUNCE_DIR = "";
var data = null;       // {tracks:[...], clips:[...]}
var opts = null;       // build options from the UI
var queue = [], bounced = [], total = 0;
var saved = null, job = null, poll = null;

// Large data goes to node through a named dict, not a message.
function toEngine(sel, obj) { var d = new Dict("sps_manifest"); d.parse(JSON.stringify(obj)); outlet(1, sel, "sps_manifest"); }
function ui(sel, obj) { outlet(0, sel, JSON.stringify(obj)); }
function status(text, kind) { ui("status", { text: text, kind: kind || "" }); }
function str(api, prop) { var v = api.get(prop); return (v instanceof Array) ? v.join(" ") : String(v); }
function num(api, prop) { var v = api.get(prop); return Number((v instanceof Array) ? v[0] : v); }

// Dictionary properties (routing) come back as JSON text; unwrap {"prop": value} if present.
function dict(api, prop) {
  try { var o = JSON.parse(str(api, prop)); return (o && o[prop] !== undefined) ? o[prop] : o; }
  catch (e) { return null; }
}

// ---- startup ----
function bang() { // [live.thisdevice]: the Live API is usable from now on
  ready = true;
  outlet(1, "hello");
  if (pendingScan) scan();
}

// ---- messages from node ----
var uiUrl = "";
function ui_url(u) { uiUrl = u; outlet(0, "url", u); } // node knows its own folder; the page lives next to it
function log(t) { outlet(1, "log", t); post("Sample Pack Studio: " + t + "\n"); }
function paths(json) { BOUNCE_DIR = JSON.parse(json).bounces; }
function planned(json) { outlet(0, "planned", json); }
function built(json) { outlet(0, "built", json); status("Pack built.", "ok"); }
function failed(json) { outlet(0, "failed", json); }

// ---- scan ----
function scan() {
  if (!ready) { pendingScan = true; return; }
  status("Reading the Set…");
  var me = new LiveAPI("this_device canonical_parent");
  var song = new LiveAPI("live_set");
  var n = song.getcount("tracks");
  var tracks = [], clips = [];
  for (var i = 0; i < n; i++) {
    var tp = "live_set tracks " + i;
    var t = new LiveAPI(tp);
    if (t.id == me.id) continue;
    var name = str(t, "name");
    var tr = { index: i, name: name, midi: num(t, "has_midi_input") == 1, group: num(t, "is_foldable") == 1,
      audioClips: 0, midiClips: 0 };
    var clipPaths = [];
    var na = t.getcount("arrangement_clips");
    for (var j = 0; j < na; j++) clipPaths.push(tp + " arrangement_clips " + j);
    var ns = t.getcount("clip_slots");
    var slot = new LiveAPI();
    for (var k = 0; k < ns; k++) {
      slot.path = tp + " clip_slots " + k;
      if (num(slot, "has_clip") == 1) clipPaths.push(tp + " clip_slots " + k + " clip");
    }
    var c = new LiveAPI();
    for (var p = 0; p < clipPaths.length; p++) {
      c.path = clipPaths[p];
      if (num(c, "is_audio_clip") == 1) {
        tr.audioClips++;
        clips.push({ track: name, clip: str(c, "name"), beats: num(c, "length"),
          loop_on: num(c, "looping") == 1, path: str(c, "file_path") });
      } else tr.midiClips++;
    }
    tracks.push(tr);
  }
  data = { tracks: tracks, clips: clips };
  ui("tracks", tracks);
  status(clips.length + " audio clips on " + tracks.length + " tracks.");
  plan(JSON.stringify({ include_licensed: false }));
}

function plan(json) {
  if (!data) return;
  var o = JSON.parse(json);
  toEngine("plan", { clips: data.clips, include_licensed: !!o.include_licensed });
}

// Device names and Simpler sample paths on a track (racks/drum racks included), for the licence check.
function sources(p, depth, out) {
  var holder = new LiveAPI(p), n = holder.getcount("devices");
  for (var i = 0; i < n; i++) {
    var dp = p + " devices " + i, d = new LiveAPI(dp);
    out.push(str(d, "name"));
    if (str(d, "class_name") == "OriginalSimpler") {
      var s = new LiveAPI(dp + " sample");
      if (s.id != 0) out.push(str(s, "file_path"));
    }
    if (depth < 4 && num(d, "can_have_chains") == 1) {
      var nc = d.getcount("chains");
      for (var c = 0; c < nc; c++) sources(dp + " chains " + c, depth + 1, out);
    }
  }
  return out;
}

// ---- build: bounce ticked tracks one by one, then hand everything to node ----
function build(json) {
  if (!data || job) return;
  opts = JSON.parse(json);
  queue = (opts.bounce || []).slice();
  total = queue.length;
  bounced = [];
  if (!queue.length) return finish();
  if (!BOUNCE_DIR) { status("Engine not ready yet, try again in a moment.", "err"); return; }
  var me = new LiveAPI("this_device canonical_parent"), song = new LiveAPI("live_set");
  saved = { type: dict(me, "input_routing_type"), channel: dict(me, "input_routing_channel"),
    monitor: num(me, "current_monitoring_state"), loop: num(song, "loop"), time: num(song, "current_song_time") };
  nextBounce();
}

function trackByIndex(i) {
  for (var k = 0; k < data.tracks.length; k++) if (data.tracks[k].index == i) return data.tracks[k];
  return null;
}

// Setting a routing dict from JS: try the known forms, keep the one that reads back right.
function setRouting(api, prop, entry) {
  var want = String(entry.identifier);
  var forms = [
    function () { api.set(prop, JSON.stringify({ identifier: entry.identifier })); },
    function () { api.set(prop, JSON.stringify(entry)); },
    function () { api.set(prop, "identifier", entry.identifier); },
  ];
  for (var i = 0; i < forms.length; i++) {
    try { forms[i](); } catch (e) {}
    var now = dict(api, prop);
    if (now && String(now.identifier) == want) return true;
  }
  log("could not set " + prop + " to " + JSON.stringify(entry) + "; now " + str(api, prop));
  return false;
}

function nextBounce() {
  if (!queue.length) return endBounces(false);
  var tr = trackByIndex(queue.shift());
  var me = new LiveAPI("this_device canonical_parent"), song = new LiveAPI("live_set");
  var types = dict(me, "available_input_routing_types") || [];
  var hit = null;
  for (var i = 0; i < types.length; i++) {
    var dn = types[i].display_name;
    if (dn == tr.name || dn == (tr.index + 1) + "-" + tr.name) { hit = types[i]; break; }
  }
  if (!hit || !setRouting(me, "input_routing_type", hit)) {
    status("Skipped " + tr.name + ": can't route it to this track.", "err");
    return nextBounce();
  }
  var chans = dict(me, "available_input_routing_channels") || [], ch = null;
  for (var c = 0; c < chans.length; c++) if (chans[c].display_name == "Post FX") ch = chans[c];
  if (ch) setRouting(me, "input_routing_channel", ch);
  me.set("current_monitoring_state", 0); // In: the device hears the routed track (and outputs silence)

  var end = num(song, "last_event_time") || num(song, "song_length");
  var file = BOUNCE_DIR + "/" + Date.now() + "-" + tr.name.replace(/[^A-Za-z0-9 _-]/g, "") + ".wav";
  job = { track: tr, file: file, end: end + TAIL_BEATS, started: Date.now(), sources: sources("live_set tracks " + tr.index, 0, []) };
  song.call("stop_playing");
  song.set("loop", 0);
  song.set("back_to_arranger", 0);
  song.set("current_song_time", 0);
  outlet(2, "open", file);
  outlet(2, 1);
  song.call("start_playing");
  status("Bouncing " + tr.name + " (" + (total - queue.length) + " of " + total + ")…");
  poll = new Task(tick, this);
  poll.interval = 200;
  poll.repeat();
}

function tick() {
  var song = new LiveAPI("live_set");
  var pos = num(song, "current_song_time");
  ui("progress", { track: job.track.name, pos: pos, end: job.end, n: total - queue.length, total: total });
  var stoppedByUser = num(song, "is_playing") == 0 && Date.now() - job.started > 1000;
  if (pos < job.end && !stoppedByUser) return;
  poll.cancel();
  outlet(2, 0);
  song.call("stop_playing");
  if (stoppedByUser) return endBounces(true);
  bounced.push({ track: job.track.name, path: job.file, sources: job.sources });
  job = null;
  var t = new Task(nextBounce, this); // give sfrecord~ a moment to close the file
  t.schedule(300);
}

function cancel() {
  if (!job) return;
  new LiveAPI("live_set").call("stop_playing"); // tick() sees the stop and cleans up
}

function endBounces(cancelled) {
  job = null;
  var me = new LiveAPI("this_device canonical_parent"), song = new LiveAPI("live_set");
  if (saved) {
    if (saved.type) setRouting(me, "input_routing_type", saved.type);
    if (saved.channel) setRouting(me, "input_routing_channel", saved.channel);
    me.set("current_monitoring_state", saved.monitor);
    song.set("loop", saved.loop);
    song.set("current_song_time", saved.time);
    saved = null;
  }
  if (cancelled) { status("Bounce stopped. Nothing was built.", "err"); ui("idle", {}); return; }
  finish();
}

function finish() {
  status("Copying and sorting sounds…");
  toEngine("build", { clips: data.clips, bounces: bounced,
    include_licensed: !!opts.include_licensed, pack_name: opts.pack_name || "" });
}

function reveal(p) { outlet(1, "reveal", p || ""); }
