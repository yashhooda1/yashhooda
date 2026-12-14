// js/hoodarun-ics.js: builds a calendar (.ics) file for a HoodaRun workout, in the browser.
// The Workout app on Apple Watch can't read calendar events, so this is a reminder with the
// steps in the notes, not a Watch workout. Input is the same compiled workout JSON
// (hooda.workouts.custom/v1) that "Send to Apple Watch" and "Copy JSON" use.
// Classic script: sets window.HoodaRunICS. tests/hoodarun-ics.test.js loads it with node:vm.
(function (root) {
    'use strict';

    var M_PER_MILE = 1609.34;
    var DEFAULT_MPS = M_PER_MILE / 510;   // 8:30/mi when a distance step has no pace target
    var OPEN_SECONDS = 300;               // an "open" (lap button) step counts as 5 minutes
    var M_PER_YARD = 0.9144, MPH = 0.44704;

    // How each activity reads in the notes and which Workout app workout to start.
    // speed: assumed m/s for a distance step with no speed target. app: HoodaRun on iPhone
    // can schedule it on the Watch today.
    var STRENGTH = { verb: 'Work', category: 'Strength', speed: DEFAULT_MPS, app: true,
                     kind: function () { return ['strength workout', 'a Strength workout']; } };
    var ACTS = {
        running: { verb: 'Run', category: 'Running', speed: DEFAULT_MPS, app: true,
                   kind: function (w) { return w.location === 'indoor' ? ['treadmill run', 'an Indoor Run'] : ['outdoor run', 'an Outdoor Run']; } },
        traditional_strength_training: STRENGTH,
        functional_strength_training: STRENGTH,
        cycling: { verb: 'Ride', category: 'Cycling', speed: 16 * MPH, app: true,
                   kind: function (w) { return w.location === 'indoor' ? ['indoor ride', 'an Indoor Cycle'] : ['outdoor ride', 'an Outdoor Cycle']; } },
        swimming: { verb: 'Swim', category: 'Swimming', speed: 100 * M_PER_YARD / 120, app: true,
                    kind: function (w) { return w.swimming_location === 'open_water' ? ['open water swim', 'an Open Water Swim'] : ['pool swim', 'a Pool Swim']; } },
        elliptical: { verb: 'Work', category: 'Elliptical', speed: DEFAULT_MPS, app: true,
                      kind: function () { return ['elliptical workout', 'an Elliptical workout']; } },
        cross_training: { verb: 'Work', category: 'Cross Training', speed: DEFAULT_MPS, app: true,
                          kind: function () { return ['cross training session', 'a Cross Training workout']; } },
        stair_climbing: { verb: 'Climb', category: 'Stair Climbing', speed: DEFAULT_MPS, app: true,
                          kind: function () { return ['stair climber workout', 'a Stair Stepper workout']; } },
        rowing: { verb: 'Row', category: 'Rowing', speed: 500 / 135, app: true,
                  kind: function () { return ['rowing workout', 'a Rower workout']; } }
    };
    function act(w) { return ACTS[w && w.activity] || ACTS.running; }

    // ------------------------------------------------------------------ text helpers
    function pace(mps) {
        var s = Math.round(M_PER_MILE / mps);
        return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    }
    function goalText(g, w) {
        if (!g || g.type === 'open') return 'open (press lap to move on)';
        if (g.type === 'distance' && w && w.activity === 'swimming') {
            var yd = g.meters / M_PER_YARD;
            return Math.abs(g.meters - Math.round(g.meters)) > 0.05 && Math.abs(yd - Math.round(yd)) < 0.05
                ? Math.round(yd) + ' yd' : Math.round(g.meters) + ' m';
        }
        if (g.type === 'distance') {
            var mi = g.meters / M_PER_MILE;
            return Math.abs(mi - Math.round(mi * 100) / 100) < 0.005 && mi >= 0.99
                ? (+mi.toFixed(2)) + ' mi' : (+g.meters.toFixed(0)) + ' m';
        }
        var s = Math.round(g.seconds);
        return s < 60 ? s + 's' : Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    }
    function alertText(a, w) {
        if (!a) return '';
        if (a.type === 'hr_zone') return ' @ HR zone ' + a.zone;
        if (a.type === 'speed' && w && w.activity === 'cycling') {
            return ' @ ' + (+(a.min_mps / MPH).toFixed(1)) + '-' + (+(a.max_mps / MPH).toFixed(1)) + ' mph';
        }
        if (a.type === 'speed') return ' @ ' + pace(a.max_mps) + '-' + pace(a.min_mps) + '/mi';
        return '';
    }
    function stepLine(item, w) {
        var st = item.step;
        if (st.display_name) return st.display_name + (st.goal && st.goal.type === 'time' && st.display_name === 'Rest' ? ' ' + goalText(st.goal, w) : '') + alertText(st.alert, w);
        var label = item.purpose === 'recovery' ? 'Recover ' : act(w).verb + ' ';
        return label + goalText(st.goal, w) + alertText(st.alert, w);
    }

    // ------------------------------------------------------------------ duration
    function stepSeconds(st, w) {
        var g = st && st.goal;
        if (!g || g.type === 'open') return OPEN_SECONDS;
        if (g.type === 'time') return g.seconds;
        var a = st.alert, mps = a && a.type === 'speed' ? (a.min_mps + a.max_mps) / 2 : act(w).speed;
        return g.meters / mps;
    }
    // Estimated minutes, rounded up to the next 5, never under 15.
    function estimateMinutes(w) {
        var secs = 0;
        if (act(w) !== STRENGTH) {
            if (w.warmup) secs += stepSeconds(w.warmup, w);
            (w.blocks || []).forEach(function (b) {
                var one = (b.steps || []).reduce(function (t, s) { return t + stepSeconds(s.step, w); }, 0);
                secs += one * (b.iterations || 1);
            });
            if (w.cooldown) secs += stepSeconds(w.cooldown, w);
        } else {
            secs = w.estimated_seconds || 1800;
        }
        return Math.max(15, Math.ceil(secs / 60 / 5) * 5);
    }

    // ------------------------------------------------------------------ notes
    function notes(w, minutes) {
        var a = act(w), kind = a.kind(w);
        var lines = ['HoodaRun workout: ' + w.display_name + ' (' + kind[0] + ')', 'About ' + minutes + ' min.', ''];
        var n = 0;
        if (w.warmup) lines.push((++n) + '. Warmup: ' + goalText(w.warmup.goal, w) + alertText(w.warmup.alert, w));
        (w.blocks || []).forEach(function (b) {
            if ((b.iterations || 1) > 1) {
                lines.push((++n) + '. Repeat ' + b.iterations + 'x:');
                b.steps.forEach(function (s) { lines.push('   - ' + stepLine(s, w)); });
            } else {
                b.steps.forEach(function (s) { lines.push((++n) + '. ' + stepLine(s, w)); });
            }
        });
        if (w.cooldown) lines.push((++n) + '. Cooldown: ' + goalText(w.cooldown.goal, w) + alertText(w.cooldown.alert, w));
        lines.push('');
        lines.push('This is a calendar reminder, not a Watch workout. Start ' + kind[1] +
            ' in the Workout app and follow these steps.' +
            (!a.app ? '' : a === STRENGTH ? ' HoodaRun on iPhone can put it on your Watch with each set and rest as its own step.'
                : w.activity === 'running' ? ' HoodaRun on iPhone can put it on your Watch with pace and heart-rate alerts.'
                : w.activity === 'cycling' ? ' HoodaRun on iPhone can put it on your Watch with speed and heart-rate alerts.'
                : ' HoodaRun on iPhone can put it on your Watch step by step.'));
        lines.push('Built at https://yashhooda.ai/#hoodarun');
        return lines.join('\n');
    }

    // ------------------------------------------------------------------ iCalendar
    // RFC 5545 §3.3.11: escape backslash, semicolon, comma; newlines become \n.
    function escapeText(s) {
        return String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,')
            .replace(/\r\n|\r|\n/g, '\\n');
    }
    // RFC 5545 §3.1: lines are at most 75 octets; continuation lines start with one space.
    // Counts UTF-8 bytes and never splits a character.
    function fold(line) {
        var out = [], cur = '', bytes = 0, limit = 75;
        Array.from(line).forEach(function (ch) {
            var cp = ch.codePointAt(0);
            var n = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
            if (bytes + n > limit) { out.push(cur); cur = ' '; bytes = 1; limit = 75; }
            cur += ch; bytes += n;
        });
        out.push(cur);
        return out.join('\r\n');
    }
    function pad(n) { return String(n).padStart(2, '0'); }
    // Floating local time (no Z, no TZID): calendars show it at that clock time
    // in the device's own time zone, which is what the person typed.
    function floating(d) {
        return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) + 'T' +
            pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + '00';
    }
    function dateOnly(d) { return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()); }
    function utcStamp(d) { return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''); }
    function newUid() {
        var c = root.crypto;
        var id = c && c.randomUUID ? c.randomUUID()
            : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (x) {
                var r = Math.random() * 16 | 0; return (x === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
            });
        return id + '@yashhooda.ai';
    }

    // opts: { name, date: 'YYYY-MM-DD', time: 'HH:MM' or null (null = all-day event), workout, now?: Date, uid?: string }
    function build(opts) {
        var w = opts.workout;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(opts.date || '')) throw new Error('Pick a date');
        var p = opts.date.split('-').map(Number);
        var minutes = estimateMinutes(w);
        var name = opts.name || w.display_name;
        var lines = [
            'BEGIN:VCALENDAR',
            'VERSION:2.0',
            'PRODID:-//yashhooda.ai//HoodaRun Workout Builder//EN',
            'CALSCALE:GREGORIAN',
            'METHOD:PUBLISH',
            'BEGIN:VEVENT',
            'UID:' + (opts.uid || newUid()),
            'DTSTAMP:' + utcStamp(opts.now || new Date())
        ];
        var timed = /^\d{2}:\d{2}$/.test(opts.time || '');
        if (timed) {
            var t = opts.time.split(':').map(Number);
            // Wall-clock arithmetic in UTC fields, so DST never shifts a floating time.
            var start = new Date(Date.UTC(p[0], p[1] - 1, p[2], t[0], t[1]));
            var end = new Date(start.getTime() + minutes * 60000);
            lines.push('DTSTART:' + floating(start), 'DTEND:' + floating(end));
        } else {
            var day = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
            var next = new Date(day.getTime() + 86400000);
            lines.push('DTSTART;VALUE=DATE:' + dateOnly(day), 'DTEND;VALUE=DATE:' + dateOnly(next));
        }
        lines.push(
            'SUMMARY:' + escapeText(name),
            'DESCRIPTION:' + escapeText(notes(w, minutes)),
            'URL:https://yashhooda.ai/#hoodarun',
            'CATEGORIES:' + escapeText(act(w).category)
        );
        // Timed: 15 minutes before. All day: 7 AM that morning (7 hours after the day starts),
        // since a "before" alert on an all-day event would fire the night before.
        lines.push('BEGIN:VALARM', 'ACTION:DISPLAY',
            'DESCRIPTION:' + escapeText(timed ? name + ' in 15 minutes' : name + ' today'),
            'TRIGGER:' + (timed ? '-PT15M' : 'PT7H'), 'END:VALARM');
        lines.push('END:VEVENT', 'END:VCALENDAR');
        return lines.map(fold).join('\r\n') + '\r\n';
    }

    function filename(name, date) {
        var slug = String(name || 'workout').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'workout';
        return 'hoodarun-' + slug + '-' + date + '.ics';
    }

    // Browser only: hands the .ics to the device, which offers to add it to Calendar.
    function download(opts) {
        var text = build(opts);
        var blob = new Blob([text], { type: 'text/calendar;charset=utf-8' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url; a.download = filename(opts.name || opts.workout.display_name, opts.date);
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
        return text;
    }

    root.HoodaRunICS = { build: build, download: download, filename: filename,
        estimateMinutes: estimateMinutes, escapeText: escapeText, fold: fold };
})(typeof window !== 'undefined' ? window : globalThis);
