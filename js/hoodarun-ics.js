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

    // ------------------------------------------------------------------ text helpers
    function pace(mps) {
        var s = Math.round(M_PER_MILE / mps);
        return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    }
    function goalText(g) {
        if (!g || g.type === 'open') return 'open (press lap to move on)';
        if (g.type === 'distance') {
            var mi = g.meters / M_PER_MILE;
            return Math.abs(mi - Math.round(mi * 100) / 100) < 0.005 && mi >= 0.99
                ? (+mi.toFixed(2)) + ' mi' : (+g.meters.toFixed(0)) + ' m';
        }
        var s = Math.round(g.seconds);
        return s < 60 ? s + 's' : Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    }
    function alertText(a) {
        if (!a) return '';
        if (a.type === 'hr_zone') return ' @ HR zone ' + a.zone;
        if (a.type === 'speed') return ' @ ' + pace(a.max_mps) + '-' + pace(a.min_mps) + '/mi';
        return '';
    }
    function stepLine(item) {
        var st = item.step;
        if (st.display_name) return st.display_name + (st.goal && st.goal.type === 'time' && st.display_name === 'Rest' ? ' ' + goalText(st.goal) : '') + alertText(st.alert);
        var label = item.purpose === 'recovery' ? 'Recover ' : 'Run ';
        return label + goalText(st.goal) + alertText(st.alert);
    }

    // ------------------------------------------------------------------ duration
    function stepSeconds(st) {
        var g = st && st.goal;
        if (!g || g.type === 'open') return OPEN_SECONDS;
        if (g.type === 'time') return g.seconds;
        var a = st.alert, mps = a && a.type === 'speed' ? (a.min_mps + a.max_mps) / 2 : DEFAULT_MPS;
        return g.meters / mps;
    }
    // Estimated minutes, rounded up to the next 5, never under 15.
    function estimateMinutes(w) {
        var secs = 0;
        if (w.activity === 'running') {
            if (w.warmup) secs += stepSeconds(w.warmup);
            (w.blocks || []).forEach(function (b) {
                var one = (b.steps || []).reduce(function (t, s) { return t + stepSeconds(s.step); }, 0);
                secs += one * (b.iterations || 1);
            });
            if (w.cooldown) secs += stepSeconds(w.cooldown);
        } else {
            secs = w.estimated_seconds || 1800;
        }
        return Math.max(15, Math.ceil(secs / 60 / 5) * 5);
    }

    // ------------------------------------------------------------------ notes
    function notes(w, minutes) {
        var running = w.activity === 'running';
        var kind = running ? (w.location === 'indoor' ? 'treadmill run' : 'outdoor run') : 'strength workout';
        var lines = ['HoodaRun workout: ' + w.display_name + ' (' + kind + ')', 'About ' + minutes + ' min.', ''];
        var n = 0;
        if (w.warmup) lines.push((++n) + '. Warmup: ' + goalText(w.warmup.goal) + alertText(w.warmup.alert));
        (w.blocks || []).forEach(function (b) {
            if ((b.iterations || 1) > 1) {
                lines.push((++n) + '. Repeat ' + b.iterations + 'x:');
                b.steps.forEach(function (s) { lines.push('   - ' + stepLine(s)); });
            } else {
                b.steps.forEach(function (s) { lines.push((++n) + '. ' + stepLine(s)); });
            }
        });
        if (w.cooldown) lines.push((++n) + '. Cooldown: ' + goalText(w.cooldown.goal) + alertText(w.cooldown.alert));
        lines.push('');
        lines.push('This is a calendar reminder, not a Watch workout. Start ' +
            (running ? (w.location === 'indoor' ? 'an Indoor Run' : 'an Outdoor Run') : 'a Strength workout') +
            ' in the Workout app and follow these steps. HoodaRun on iPhone can put it on your Watch with pace and heart-rate alerts.');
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
            'CATEGORIES:' + escapeText(w.activity === 'running' ? 'Running' : 'Strength')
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
