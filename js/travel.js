/* ── TRAVEL LOG ─────────────────────────────────────────────────────────
 * Renders the #travel section. Each trip is one entry in TRIPS: add a new
 * trip by dropping photos into images/travel/<folder>/ (full size + a
 * square -thumb.jpg) and adding an object below. Captions are optional.
 * Reuses the shared photo lightbox from the Snow Album (snow-lightbox).
 * ─────────────────────────────────────────────────────────────────────── */
(function () {
  const TRIPS = [
    {
      id: 'nyc-2024',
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
      id: 'colorado-2025',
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
      const clip = t.clip ? `
        <figure class="travel-clip">
          <video src="${t.folder}/${t.clip.src}" poster="${t.folder}/${t.clip.poster}" autoplay muted loop playsinline preload="metadata" aria-label="${esc(t.clip.caption)}"></video>
          <figcaption>● ${esc(t.clip.caption)}</figcaption>
        </figure>` : '';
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
          <div class="snow-grid travel-grid">${clip}${thumbs}</div>
        </div>`;
    }).join('');

    const photoCount = TRIPS.reduce((n, t) => n + t.photos.length, 0);
    root.innerHTML = `
      <div class="travel-stats">
        <div class="travel-stat"><strong>${TRIPS.length}</strong><span>Trips</span></div>
        <div class="travel-stat"><strong>${photoCount}</strong><span>Photos</span></div>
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
      const thumb = e.target.closest('.travel-thumb');
      if (thumb) openTravelLightbox(thumb.dataset.trip, Number(thumb.dataset.index));
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', render);
  else render();
})();
