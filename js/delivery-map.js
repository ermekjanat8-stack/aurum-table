import { el } from './ui.js';
import { t } from './i18n.js';
let leafletPromise;
function loadLeaflet() {
  if (!leafletPromise)
    leafletPromise = new Promise((resolve, reject) => {
      const css = el('link', { rel: 'stylesheet', href: '/assets/vendor/leaflet/leaflet.css' });
      const script = el('script', { src: '/assets/vendor/leaflet/leaflet.js' });
      script.onload = () => resolve(window.L);
      script.onerror = () => {
        css.remove();
        script.remove();
        leafletPromise = null;
        reject(new Error('Map unavailable'));
      };
      document.head.append(css, script);
    });
  return leafletPromise;
}
export function deliveryMap(policy, { coords = null, onSelect = null } = {}) {
  const wrapper = el('div', { class: 'delivery-map-wrapper' });
  const button = el(
    'button',
    { type: 'button', class: 'btn btn-outline' },
    t(onSelect ? 'checkoutMap' : 'trackingMap'),
  );
  const canvas = el('div', {
    class: 'delivery-map',
    role: 'region',
    'aria-label': t('mapLabel'),
    hidden: '',
  });
  const attribution = el('p', { class: 'map-attribution', hidden: '' });
  attribution.append(
    el(
      'a',
      {
        href: 'https://www.openstreetmap.org/copyright',
        target: '_blank',
        rel: 'noopener noreferrer',
      },
      t('mapAttribution'),
    ),
  );
  const status = el('p', { class: 'field-help', role: 'status' });
  wrapper.append(button, canvas, attribution, status);
  let map,
    marker,
    current = coords;
  wrapper.updatePoint = (value) => {
    current = value;
  };
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      const L = await loadLeaflet();
      canvas.hidden = false;
      attribution.hidden = false;
      map = L.map(canvas, {
        attributionControl: false,
        scrollWheelZoom: false,
        minZoom: 12,
        maxZoom: 16,
      }).setView([current?.lat || policy.center.lat, current?.lng || policy.center.lng], 13);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 16,
        updateWhenIdle: true,
        keepBuffer: 0,
        referrerPolicy: 'strict-origin-when-cross-origin',
      }).addTo(map);
      L.rectangle(
        [
          [policy.zone.south, policy.zone.west],
          [policy.zone.north, policy.zone.east],
        ],
        { color: '#C9A55C', weight: 1, fillOpacity: 0.025, interactive: false },
      ).addTo(map);
      const update = () => {
        if (!current) return;
        if (marker) marker.setLatLng([current.lat, current.lng]);
        else
          marker = L.circleMarker([current.lat, current.lng], {
            color: '#C9A55C',
            fillColor: '#C9A55C',
            fillOpacity: 1,
            radius: 7,
          }).addTo(map);
        status.textContent = t('mapSelected', {
          lat: current.lat.toFixed(5),
          lng: current.lng.toFixed(5),
        });
      };
      update();
      wrapper.updatePoint = (value) => {
        current = value;
        update();
      };
      if (onSelect)
        map.on('click', ({ latlng }) => {
          current = { lat: Number(latlng.lat.toFixed(6)), lng: Number(latlng.lng.toFixed(6)) };
          update();
          onSelect(current);
        });
      button.hidden = true;
      window.addEventListener('pagehide', () => map.remove(), { once: true });
    } catch {
      status.textContent = t('checkoutMapError');
      button.disabled = false;
    }
  });
  return wrapper;
}
