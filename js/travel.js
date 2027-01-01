/* ── TRAVEL LOG ─────────────────────────────────────────────────────────
 * Renders the #travel section. Each trip is one entry in TRIPS: add a new
 * trip by dropping photos into images/travel/<folder>/ (full size + a
 * square -thumb.jpg) and adding an object below. Captions are optional.
 * Reuses the shared photo lightbox from the Snow Album (snow-lightbox).
 * ─────────────────────────────────────────────────────────────────────── */
(function () {
  const TRIPS = [
    {
      id: 'nyc-nye-2026',
      when: '2026-12',
      tab: '🎆 NYC + Midnight Run',
      title: 'New York City for New Year’s',
      date: 'Dec 30, 2026 – Jan 1, 2027',
      icon: '🎆',
      blurb: 'Flew to New York to ring in 2027 at the NYRR Midnight Run: a hilly 4 miles through Central Park at midnight, about 31°F at the start, and 39th overall out of 4,040. Plus Times Square by day and by night, the subway, a spot in NYRR’s New Year’s Instagram story, and a last look at the skyline, the Statue of Liberty and Central Park after takeoff from Newark on the way home.',
      folder: 'images/travel/nyc-nye-2026',
      race: {
        name: 'NYRR Midnight Run (4 mi, Central Park)',
        date: 'Dec 31, 2026 into Jan 1, 2027',
        time: '25:20',
        pace: '6:20 /mi',
        places: [
          { label: 'Overall', value: '39 / 4,040' },
          { label: 'Gender', value: '36 / 1,889' },
          { label: 'M 25–29', value: '9 / 329' },
        ],
        note: 'Official result from NYRR · gun time 25:21 · 3-mile split 18:58',
      },
      photos: [
        { file: 'nye-results', caption: 'Midnight Run result: 25:20, 39th of 4,040' },
        { file: 'nye-story', caption: 'In NYRR’s New Year’s story at the start line' },
        { file: 'nye4', caption: 'Midnight Run bag check, bib 1455' },
        { file: 'nye1', caption: 'Empire State Building from 34th Street' },
        { file: 'nye2', caption: 'Times Square billboards by day' },
        { file: 'nye3', caption: 'Selfie in Times Square' },
        { file: 'nye5', caption: 'Train pulling into the subway platform' },
        { file: 'nye6', caption: 'Times Square lit up at night' },
        { file: 'nye7', caption: 'Crowds and barricades in Times Square at night' },
        { file: 'nye8', caption: 'Looking up at the towers over Times Square' },
        { file: 'nye9', caption: 'Coffee in hand in Midtown' },
        { file: 'nye10', caption: 'NYPD van crossing Times Square' },
        { file: 'nye11', caption: 'Happy New Year billboards in Times Square' },
        { file: 'nye12', caption: 'Midtown crowds under the skyscrapers' },
        { file: 'nye13', caption: 'One more Times Square selfie' },
        { file: 'nye14', caption: 'Climbing out of Newark, Manhattan on the horizon' },
        { file: 'nye15', caption: 'Statue of Liberty in the harbor after takeoff' },
        { file: 'nye16', caption: 'Lower Manhattan across the Hudson' },
        { file: 'nye17', caption: 'The Manhattan skyline from the climb out of EWR' },
        { file: 'nye18', caption: 'Manhattan beyond the wing' },
        { file: 'nye19', caption: 'Golden hour over New Jersey and the city' },
        { file: 'nye20', caption: 'One last look at Manhattan on the way home' },
      ],
    },
    {
      id: 'chicago-2026',
      when: '2026-10',
      tab: '🌆 Chicago',
      title: 'Chicago',
      date: 'October 2026',
      icon: '🌆',
      blurb: 'Fall in Chicago: the Field Museum, the Chicago Theatre on State Street, the Riverwalk past Marina City and the Wrigley Building, Michigan Avenue, and the skyline from the Lakefront Trail.',
      folder: 'images/travel/chicago-2026',
      photos: [
        { file: 'chi13', caption: 'Skyline from North Avenue Beach' },
        { file: 'chi1', caption: 'Field Museum' },
        { file: 'chi2', caption: 'Chicago Theatre on State Street' },
        { file: 'chi4', caption: 'Chicago River, Marina City and the State Street Bridge' },
        { file: 'chi5', caption: 'Kayaks along the Riverwalk' },
        { file: 'chi6', caption: 'Down the river to the DuSable Bridge' },
        { file: 'chi7', caption: 'LondonHouse and Mather Tower over the Riverwalk' },
        { file: 'chi8', caption: 'Wrigley Building and Tribune Tower' },
        { file: 'chi9', caption: 'River cruise below the Wrigley clock tower' },
        { file: 'chi10', caption: 'Tribune Tower under the Chicago flag' },
        { file: 'chi11', caption: 'Michigan Avenue at Ontario, Hancock Center behind' },
        { file: 'chi12', caption: 'Michigan Avenue at golden hour' },
        { file: 'chi14', caption: 'Lakefront seawall and the skyline' },
        { file: 'chi15', caption: 'Lakefront Trail toward the Hancock and Navy Pier' },
      ],
    },
    {
      id: 'helsinki-2026',
      when: '2026-06',
      tab: '🇫🇮 Helsinki + Half',
      title: 'Helsinki, Finland',
      date: 'June 2026',
      icon: '🇫🇮',
      blurb: 'First trip to Finland to run the Björn Borg Helsinki Half Marathon. White nights (my first run started at 4:47 AM in full daylight), Senate Square in the rain, a ferry out to Suomenlinna with the lilacs in bloom, and late sunsets over the Baltic.',
      folder: 'images/travel/helsinki-2026',
      race: {
        name: 'Björn Borg Helsinki Half Marathon',
        date: 'June 6, 2026',
        time: '1:28:08',
        pace: '6:43 /mi',
        places: [
          { label: 'Overall', value: '131' },
          { label: 'Gender', value: '123' },
          { label: 'Age group', value: '82' },
        ],
        note: 'Official result · splits 5K 20:01 · 10K 40:18 · 15K 1:01:50',
      },
      clip: { src: 'hel-live.mp4', poster: 'hel-live-poster.jpg', caption: 'Sunset on the seafront, live' },
      photos: [
        { file: 'hel-results', caption: 'Helsinki Half result: 1:28:08' },
        { file: 'hel12', caption: 'Me at Senate Square, Helsinki Cathedral behind' },
        { file: 'hel-strava', caption: 'First run in Finland, daylight at 4:47 AM' },
        { file: 'hel-wing', caption: 'Sunset off the wing on the way over' },
        { file: 'hel11', caption: 'Helsinki Cathedral over Senate Square' },
        { file: 'hel2', caption: 'Central Station clock tower' },
        { file: 'hel3', caption: 'Central Station, Finnish flag flying' },
        { file: 'hel1', caption: 'National Theatre and the Ateneum, classic Mustang passing' },
        { file: 'hel10', caption: 'Rainy cobblestones near the City Museum' },
        { file: 'hel9', caption: 'Art Nouveau buildings and tram tracks' },
        { file: 'hel13', caption: 'Hufvudstadsbladet building, city centre' },
        { file: 'hel15', caption: 'Suomenlinna sea fortress' },
        { file: 'hel14', caption: 'Suomenlinna church behind the lilacs' },
        { file: 'hel16', caption: 'Lilacs in bloom on Suomenlinna' },
        { file: 'hel4', caption: 'Olympia Terminal, Port of Helsinki' },
        { file: 'hel5', caption: 'Late-night sunset over the Baltic' },
        { file: 'hel6', caption: 'Golden hour down a downtown street' },
        { file: 'hel7', caption: 'Sun rays over an intersection' },
        { file: 'hel8', caption: 'Early light down an empty street' },
      ],
    },
    {
      id: 'nyc-2026',
      when: '2026-04',
      tab: '🗽 NYC + Brooklyn Half',
      title: 'New York City',
      date: 'April 2026',
      icon: '🏃',
      blurb: 'Back in New York to run the NYCRuns Brooklyn Experience Half Marathon, plus a rainy walk past One World Trade Center, Wall Street and Times Square.',
      folder: 'images/travel/nyc-2026',
      race: {
        name: 'NYCRuns Brooklyn Experience Half Marathon',
        date: 'April 2026',
        time: '1:27:41',
        pace: '6:42 /mi',
        places: [
          { label: 'Overall', value: '284 / 23,561' },
          { label: 'Gender', value: '263 / 12,198' },
          { label: 'M 20–24', value: '49 / 1,815' },
        ],
        note: 'Preliminary results from the race tracker',
      },
      photos: [
        { file: 'bk-results', caption: 'Brooklyn Half result: 1:27:41' },
        { file: 'nyc1', caption: 'One World Trade Center in the rain' },
        { file: 'nyc2', caption: 'New York Stock Exchange' },
        { file: 'nyc3', caption: 'Times Square' },
      ],
    },
    {
      id: 'dc-2026',
      when: '2026-03',
      tab: '🏛️ Washington DC',
      title: 'Washington, DC',
      date: 'March 2026',
      icon: '🏛️',
      blurb: 'Ran the Rock ’n’ Roll Washington DC Half Marathon, then walked the National Mall from the Washington Monument to the Capitol.',
      folder: 'images/travel/dc-2026',
      race: {
        name: 'Rock ’n’ Roll Washington DC Half Marathon',
        date: 'March 21, 2026',
        time: '1:26:20',
        pace: '6:33 /mi',
        places: [
          { label: 'Overall', value: '188 / 12,493' },
          { label: 'Gender', value: '166 / 6,028' },
          { label: 'M 18–24', value: '24 / 762' },
        ],
        note: 'Official finish time; placings from the race app',
      },
      photos: [
        { file: 'dc8', caption: 'Mid-race, Lincoln Memorial behind me' },
        { file: 'dc-finisher', caption: 'Official finisher photo: 1:26:20' },
        { file: 'dc-results', caption: 'Race result and placings' },
        { file: 'dc7', caption: 'At the Capitol' },
        { file: 'dc5', caption: 'Washington Monument at sunset' },
        { file: 'dc1', caption: 'Washington Monument from the Mall' },
        { file: 'dc6', caption: 'U.S. Capitol, west front' },
        { file: 'dc3', caption: 'Capitol across the Reflecting Pool' },
        { file: 'dc4', caption: 'Capitol at golden hour' },
        { file: 'dc2', caption: 'National Gallery of Art' },
      ],
    },
    {
      id: 'nyc-blizzard-2026',
      when: '2026-02',
      tab: '🌨️ NYC Blizzard',
      title: 'NYC Nor’easter Blizzard',
      date: 'February 2026',
      icon: '🌨️',
      blurb: 'In New York for the historic February 2026 nor’easter. Snow piling up outside the hotel window over Times Square, a walk through Midtown while it came down, a run along the Hudson waterfront in the storm, and fresh tracks on the sidewalks once the city went quiet.',
      folder: 'images/travel/nyc-blizzard-2026',
      more: { href: '#snow', snowTab: 'nyc', text: 'More photos from this trip are in the Snow Album under 🗽 NYC Blizzard →' },
      clip: { src: 'bz-live.mp4', poster: 'bz-live-poster.jpg', caption: 'Times Square in the snow, live' },
      clips: [
        { src: 'bz-run.mp4', poster: 'bz-run-poster.jpg', caption: 'Running the Hudson waterfront in the blizzard (0:31)', controls: true },
      ],
      photos: [
        { file: 'bz1', caption: 'Hard Rock Cafe from the hotel window' },
        { file: 'bz2', caption: 'Times Square billboards through the snow-covered glass' },
        { file: 'bz3', caption: 'Snow stacking up on the window ledge' },
        { file: 'bz6', caption: 'Times Square in the storm' },
        { file: 'bz4', caption: 'Snow falling in Midtown' },
        { file: 'bz5', caption: 'Midtown street during the blizzard' },
        { file: 'bz7', caption: 'Snowy sidewalk at dusk' },
        { file: 'bz8', caption: 'Fresh tracks in the snow' },
        { file: 'bz9', caption: 'Times Square under falling snow' },
        { file: 'bz10', caption: 'Umbrellas crossing by M&M’s World' },
        { file: 'bz11', caption: 'Junior’s, trees caked in snow' },
        { file: 'bz12', caption: 'Tire tracks through an empty Times Square' },
        { file: 'bz15', caption: 'A car buried on a Midtown street' },
        { file: 'bz14', caption: '30°F, feels like 21°, NE wind at 12' },
        { file: 'bz13', caption: '37,000 steps on Sunday, Feb 22' },
        { file: 'bz16', caption: 'Hauling my suitcase through the snow' },
        { file: 'bz17', caption: 'Running shoes, ankle-deep' },
        { file: 'bz18', caption: 'Wrong footwear for a blizzard' },
      ],
    },
    {
      id: 'utd-grad-2024',
      when: '2024-05',
      tab: '🎓 UTD Graduation',
      title: 'Graduation at UT Dallas',
      date: 'May 2024',
      icon: '🎓',
      blurb: 'Graduated from The University of Texas at Dallas with a Bachelor of Science in Computer Science.',
      folder: 'images/travel/utd-grad-2024',
      photos: [
        { file: 'grad1', caption: 'Diploma in hand at the UTD Alumni banner' },
      ],
    },
    {
      id: 'utd-eclipse-2024',
      when: '2024-04',
      tab: '🌑 Solar Eclipse',
      title: 'Total Solar Eclipse at UT Dallas',
      date: 'April 2024',
      icon: '🌑',
      blurb: 'The April 8, 2024 total solar eclipse from the UT Dallas campus in Richardson, right in the path of totality. Clouds came and went the whole time, but they parted enough to catch the partial phases, totality and the diamond ring.',
      folder: 'images/travel/utd-eclipse-2024',
      photos: [
        { file: 'ecl1', caption: 'Totality through the clouds' },
        { file: 'ecl2', caption: 'Diamond ring as the sun comes back' },
        { file: 'ecl3', caption: 'Partial phase, a thin crescent' },
        { file: 'ecl4', caption: 'The crescent through eclipse glasses' },
        { file: 'ecl5', caption: 'Moments before totality' },
        { file: 'ecl6', caption: 'UTD eclipse glasses' },
      ],
    },
    {
      id: 'nyc-2024',
      when: '2024-07',
      tab: '🗽 New York City',
      title: 'New York City',
      date: 'July 2024',
      icon: '🗽',
      blurb: 'Summer in the city. Lower Manhattan from the harbor, the Statue of Liberty at sunset, and the view from the top of One World Trade Center.',
      folder: 'images/travel/nyc-2024',
      photos: [
        { file: 'nyc1', caption: 'Lower Manhattan skyline from the harbor' },
        { file: 'nyc2', caption: 'Statue of Liberty at sunset' },
        { file: 'nyc3', caption: 'Brooklyn and Manhattan Bridges from above' },
        { file: 'nyc4', caption: 'Hudson River and Jersey City' },
        { file: 'nyc5', caption: 'Looking north toward Midtown' },
        { file: 'nyc6', caption: 'Midtown and the Empire State Building' },
        { file: 'nyc7', caption: 'Woolworth Building and the East River bridges' },
      ],
    },
    {
      id: 'california-2019',
      when: '2019-06',
      tab: '🌉 California',
      title: 'California: Los Angeles + San Francisco',
      date: 'June 2019',
      icon: '🌉',
      blurb: 'Canyon roads in the mountains above LA, downtown from Griffith Observatory by day and the city lights by night, then up to the Marin Headlands for the Golden Gate Bridge in the fog.',
      folder: 'images/travel/california-2019',
      photos: [
        { file: 'ca5', caption: 'Golden Gate Bridge from the Marin Headlands' },
        { file: 'ca2', caption: 'Downtown LA from Griffith Observatory' },
        { file: 'ca3', caption: 'LA lights from the Griffith Observatory terrace' },
        { file: 'ca4', caption: 'The city glowing under the marine layer' },
        { file: 'ca1', caption: 'Winding canyon road in the mountains above LA' },
        { file: 'ca6', caption: 'Golden Gate and the city through the fog' },
      ],
    },
    {
      id: 'colorado-2025',
      when: '2025-08',
      tab: '🏔️ Colorado',
      title: 'Colorado',
      date: 'August 2025',
      icon: '🏔️',
      blurb: 'Canyon drives, mountain towns, forest trails and a lake under big Rocky Mountain clouds.',
      folder: 'images/travel/colorado-2025',
      clip: { src: 'co-live.mp4', poster: 'co-live-poster.jpg', caption: 'Mountain town, live' },
      photos: [
        { file: 'co1', caption: 'Pulled over on a canyon road' },
        { file: 'co2', caption: 'Granite walls and pines' },
        { file: 'co3', caption: 'Dirt roads in a mountain town' },
        { file: 'co4', caption: 'Evening light over the hills' },
        { file: 'co5', caption: 'Driving into the sunset' },
        { file: 'co6', caption: 'Forest trail' },
        { file: 'co7', caption: 'Mountain lake' },
        { file: 'co8', caption: 'Ponderosa pines on the trail' },
      ],
    },
  ];

  // newest trip first (when = YYYY-MM)
  TRIPS.sort((a, b) => b.when.localeCompare(a.when));

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function openTravelLightbox(tripId, index) {
    const trip = TRIPS.find(t => t.id === tripId);
    if (!trip || typeof closeSnowLightbox !== 'function') return;
    const lb = document.getElementById('snow-lightbox');
    const img = document.getElementById('snow-lightbox-img');
    if (!lb || !img) return;
    // shared lightbox state (declared in the main inline script)
    snowLightboxPhotos = trip.photos.map(p => `${trip.folder}/${p.file}.jpg`);
    snowIndex = index;
    img.src = snowLightboxPhotos[index];
    img.alt = trip.photos[index].caption || `${trip.title} photo`;
    document.getElementById('snow-counter').textContent = `${index + 1} / ${trip.photos.length}`;
    document.getElementById('snow-location-tag').textContent = `${trip.icon} ${trip.title} · ${trip.date}`;
    lb.classList.add('open');
    document.body.style.overflow = 'hidden';
  }

  function render() {
    const root = document.getElementById('travel-root');
    if (!root) return;

    const tabs = TRIPS.map((t, i) =>
      `<button class="snow-tab${i === 0 ? ' active' : ''}" data-trip="${t.id}" role="tab" aria-selected="${i === 0}">${esc(t.tab)} <span class="travel-tab-date">${esc(t.date)}</span></button>`
    ).join('');

    const panels = TRIPS.map((t, i) => {
      // `clip` is the short muted live loop; `clips` holds extra videos. A clip with
      // `controls: true` plays on tap with sound and gets a tall tile (portrait video).
      const clip = [t.clip, ...(t.clips || [])].filter(Boolean).map(c => c.controls ? `
        <figure class="travel-clip travel-clip--tall">
          <video src="${t.folder}/${c.src}" poster="${t.folder}/${c.poster}" controls playsinline preload="none" aria-label="${esc(c.caption)}"></video>
          <figcaption>▶ ${esc(c.caption)}</figcaption>
        </figure>` : `
        <figure class="travel-clip">
          <video src="${t.folder}/${c.src}" poster="${t.folder}/${c.poster}" autoplay muted loop playsinline preload="metadata" aria-label="${esc(c.caption)}"></video>
          <figcaption>● ${esc(c.caption)}</figcaption>
        </figure>`).join('');
      const race = t.race ? `
        <div class="travel-race">
          <div class="travel-race-head">
            <span class="travel-race-tag">🏅 Race</span>
            <div>
              <div class="travel-race-name">${esc(t.race.name)}</div>
              <div class="travel-race-date">${esc(t.race.date)}</div>
            </div>
          </div>
          <div class="travel-race-stats">
            <div class="travel-race-stat travel-race-time"><strong>${esc(t.race.time)}</strong><span>Finish</span></div>
            <div class="travel-race-stat"><strong>${esc(t.race.pace)}</strong><span>Pace</span></div>
            ${t.race.places.map(p => `<div class="travel-race-stat"><strong>${esc(p.value)}</strong><span>${esc(p.label)}</span></div>`).join('')}
          </div>
          ${t.race.note ? `<div class="travel-race-note">${esc(t.race.note)}</div>` : ''}
        </div>` : '';
      const thumbs = t.photos.map((p, j) => `
        <button class="snow-thumb travel-thumb" data-trip="${t.id}" data-index="${j}" aria-label="Open photo: ${esc(p.caption)}">
          <img src="${t.folder}/${p.file}-thumb.jpg" alt="${esc(p.caption)}" loading="lazy" width="600" height="600">
          ${p.caption ? `<span class="travel-thumb-cap">${esc(p.caption)}</span>` : ''}
        </button>`).join('');
      return `
        <div class="travel-trip${i === 0 ? ' active' : ''}" id="travel-${t.id}" role="tabpanel">
          <div class="snow-event-banner travel-banner">
            <span class="snow-event-icon">${t.icon}</span>
            <div>
              <div class="snow-event-title">${esc(t.title)} — ${esc(t.date)}</div>
              <div class="snow-event-desc">${esc(t.blurb)}</div>
            </div>
          </div>
          ${race}
          <div class="snow-grid travel-grid">${clip}${thumbs}</div>
          ${t.more ? `<a class="travel-more" href="${esc(t.more.href)}"${t.more.snowTab ? ` data-snow-tab="${esc(t.more.snowTab)}"` : ''}>${esc(t.more.text)}</a>` : ''}
        </div>`;
    }).join('');

    const photoCount = TRIPS.reduce((n, t) => n + t.photos.length, 0);
    const raceCount = TRIPS.filter(t => t.race).length;
    root.innerHTML = `
      <div class="travel-stats">
        <div class="travel-stat"><strong>${TRIPS.length}</strong><span>Trips</span></div>
        <div class="travel-stat"><strong>${photoCount}</strong><span>Photos</span></div>
        <div class="travel-stat"><strong>${raceCount}</strong><span>Races</span></div>
      </div>
      <div class="snow-tabs" role="tablist">${tabs}</div>
      ${panels}`;

    root.addEventListener('click', e => {
      const tab = e.target.closest('.snow-tab[data-trip]');
      if (tab) {
        root.querySelectorAll('.snow-tab').forEach(b => { b.classList.remove('active'); b.setAttribute('aria-selected', 'false'); });
        root.querySelectorAll('.travel-trip').forEach(p => p.classList.remove('active'));
        tab.classList.add('active');
        tab.setAttribute('aria-selected', 'true');
        document.getElementById(`travel-${tab.dataset.trip}`).classList.add('active');
        return;
      }
      // "more photos" link: open the matching Snow Album tab before jumping there
      const more = e.target.closest('.travel-more[data-snow-tab]');
      if (more) {
        // scoped to #snow (the album's switchSnowTab clears every .snow-tab, travel tabs included)
        const snow = document.getElementById('snow');
        const cat = more.dataset.snowTab;
        const snowBtn = snow && snow.querySelector(`.snow-tab[onclick*="'${cat}'"]`);
        const panel = document.getElementById(`snow-${cat}`);
        if (snowBtn && panel) {
          snow.querySelectorAll('.snow-tab').forEach(b => b.classList.remove('active'));
          snow.querySelectorAll('.snow-category').forEach(c => c.classList.remove('active'));
          snowBtn.classList.add('active');
          panel.classList.add('active');
        }
        return; // the href="#snow" still scrolls to the album
      }
      const thumb = e.target.closest('.travel-thumb');
      if (thumb) openTravelLightbox(thumb.dataset.trip, Number(thumb.dataset.index));
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', render);
  else render();
})();
