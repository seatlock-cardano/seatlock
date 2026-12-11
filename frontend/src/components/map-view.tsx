import "leaflet/dist/leaflet.css";

import L from "leaflet";
import { useEffect, useRef } from "react";

import type { EventSummary } from "../lib/data";
import type { Point } from "../lib/geo";
import { clock, soon } from "../lib/format";
import { href } from "../lib/routes";

// Maps. Leaflet is large, so `map.tsx` loads this file when a map is shown.

const pinIcon = L.divIcon({
  className: "map-pin",
  html: '<svg viewBox="0 0 34 44" width="34" height="44"><path d="M17 43S33 27 33 16.500a16 16 0 0 0-32 0C1 27 17 43 17 43z"/><circle cx="17" cy="16.500" r="6"/></svg>',
  iconSize: [34, 44],
  iconAnchor: [17, 43],
  popupAnchor: [0, -38],
});

const WORLD: L.LatLngTuple = [12, 15];

/** A map in an element, for as long as it is on the page. */
function useMap(options: L.MapOptions) {
  const element = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const start = useRef(options);
  useEffect(() => {
    const made = L.map(element.current!, {
      worldCopyJump: true,
      scrollWheelZoom: false,
      minZoom: 1,
      ...start.current,
    }).setView(WORLD, 1);
    made.attributionControl.setPrefix(false);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution:
        '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>',
    }).addTo(made);
    map.current = made;
    // Page layout can settle after the map is made.
    const watcher = new ResizeObserver(() => made.invalidateSize());
    watcher.observe(element.current!);
    return () => {
      watcher.disconnect();
      made.remove();
      map.current = null;
    };
  }, []);
  return { element, map };
}

type PinMapProps = {
  point: Point | null;
  /** Show a circle, as the point is only roughly right. */
  area?: boolean;
  /** Where to look while there is no point. */
  near?: Point;
  /** Lets someone move the point. */
  onPick?: (point: Point) => void;
  label: string;
};

export function PinMap({ point, area, near, onPick, label }: PinMapProps) {
  const isPicker = onPick !== undefined;
  // On a phone, one finger scrolls the page past a map that is only looked at.
  const { element, map } = useMap({ dragging: isPicker || !L.Browser.mobile });
  const pick = useRef(onPick);
  pick.current = onPick;

  useEffect(() => {
    if (!isPicker) return;
    const onClick = ({ latlng }: L.LeafletMouseEvent) => {
      const { lat, lng } = latlng.wrap();
      pick.current?.({ lat, lon: lng });
    };
    const made = map.current;
    made?.on("click", onClick);
    return () => void made?.off("click", onClick);
  }, [isPicker, map]);

  const { lat, lon } = point ?? {};
  useEffect(() => {
    const made = map.current;
    if (!made || lat === undefined || lon === undefined) return;
    const layer: L.Layer =
      area && !isPicker
        ? L.circle([lat, lon], { radius: 900, color: "#0033ad", weight: 2, interactive: false })
        : L.marker([lat, lon], { icon: pinIcon, draggable: isPicker, keyboard: false, alt: "Pin" }).on(
            "dragend",
            ({ target }) => {
              const moved = (target as L.Marker).getLatLng().wrap();
              pick.current?.({ lat: moved.lat, lon: moved.lng });
            },
          );
    layer.addTo(made);
    const ring =
      area && isPicker
        ? L.circle([lat, lon], { radius: 900, color: "#0033ad", weight: 2, interactive: false }).addTo(made)
        : null;
    // Come closer, but leave the zoom alone if they chose one.
    made.setView([lat, lon], Math.max(made.getZoom(), area ? 13 : 15), { animate: false });
    return () => {
      layer.remove();
      ring?.remove();
    };
  }, [lat, lon, area, isPicker, map]);

  const hasPoint = point !== null;
  const { lat: nearLat, lon: nearLon } = near ?? {};
  useEffect(() => {
    if (!hasPoint && nearLat !== undefined && nearLon !== undefined) {
      map.current?.setView([nearLat, nearLon], 11, { animate: false });
    }
  }, [hasPoint, nearLat, nearLon, map]);

  return <div ref={element} className={`map ${isPicker ? "picker" : ""}`} role="region" aria-label={label} />;
}

/** Every event that has a place, with those in the same place under one pin. */
export function EventsMap({ summaries, now }: { summaries: EventSummary[]; now: number }) {
  const { element, map } = useMap({});
  const key = summaries
    .map(({ event, details: { location } }) => `${event.eventId}:${location?.lat}:${location?.lon}`)
    .join();
  const fitted = useRef("");
  useEffect(() => {
    const made = map.current;
    if (!made) return;
    const places = new Map<string, EventSummary[]>();
    for (const summary of summaries) {
      const { location } = summary.details;
      if (!location) continue;
      const at = `${location.lat},${location.lon}`;
      places.set(at, [...(places.get(at) ?? []), summary]);
    }
    const group = L.featureGroup();
    for (const [, here] of places) {
      const { lat, lon } = here[0]!.details.location!;
      // Names come from anyone, so they go in as text, never as HTML.
      const popup = document.createElement("div");
      popup.className = "map-events";
      for (const { event } of here) {
        const link = document.createElement("a");
        link.href = href.event(event.eventId);
        link.textContent = event.record.name;
        const when = document.createElement("span");
        when.textContent = `${soon(event.record.eventStart, now)}, ${clock(event.record.eventStart)}`;
        popup.append(link, when);
      }
      const alt = here.map(({ event }) => event.record.name).join(", ");
      L.marker([lat, lon], { icon: pinIcon, alt }).bindPopup(popup, { maxHeight: 220 }).addTo(group);
    }
    group.addTo(made);
    if (places.size > 0 && fitted.current !== key) {
      fitted.current = key;
      made.fitBounds(group.getBounds(), { padding: [50, 50], maxZoom: 14, animate: false });
    }
    return () => void group.remove();
    // Redrawn when the events change, not every time the clock ticks: that
    // would close an open popup.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, map]);
  return <div ref={element} className="map tall" role="region" aria-label="Events on a map" />;
}
