import React, { useEffect, useState } from "react";
import { OSM_AVAILABILITY_LABEL, OSM_COPYRIGHT, OSM_COPYRIGHT_URL, osmCapacityLabel, osmPriceLabel, type OsmBBox, type OsmCluster, type OsmParkingFeature } from "../server/osmCatalogue";

export interface OsmViewportPayload {
  mode: "parks" | "clusters";
  parks: OsmParkingFeature[];
  clusters: OsmCluster[];
  inView: number;
  total: number;
  note?: string;
}

export function useOsmViewport(bounds: OsmBBox | null): OsmViewportPayload | null {
  const [payload, setPayload] = useState<OsmViewportPayload | null>(null);
  const key = bounds ? [bounds.south, bounds.west, bounds.north, bounds.east].map((value) => value.toFixed(3)).join(",") : "";

  useEffect(() => {
    if (!bounds) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({
        south: String(bounds.south),
        west: String(bounds.west),
        north: String(bounds.north),
        east: String(bounds.east),
      });
      fetch(`/api/osm-car-parks?${params}`, { signal: controller.signal, headers: { Accept: "application/json" } })
        .then((response) => response.json())
        .then((data: OsmViewportPayload) => {
          if (data && (Array.isArray(data.parks) || Array.isArray(data.clusters))) setPayload(data);
        })
        .catch(() => undefined);
    }, 350);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
    // key is the rounded bounds. The bounds object itself changes every idle event.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return payload;
}

export const OsmCopyright: React.FC<{ className?: string }> = ({ className }) => (
  <a
    href={OSM_COPYRIGHT_URL}
    target="_blank"
    rel="noopener noreferrer"
    className={className ?? "pointer-events-auto inline-flex min-h-11 items-center rounded-full bg-white/95 px-3 text-[11px] font-semibold text-slate-700 shadow border border-slate-200"}
  >
    {OSM_COPYRIGHT}
  </a>
);

export const OsmCarParkCard: React.FC<{ park: OsmParkingFeature; onClose: () => void }> = ({ park, onClose }) => (
  <article className="pointer-events-auto absolute bottom-3 left-3 right-3 z-[600] max-h-[46vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-3 shadow-xl sm:left-4 sm:right-auto sm:max-w-[20rem]">
    <div className="flex items-start justify-between gap-2">
      <h3 className="min-w-0 break-words text-sm font-bold text-slate-900">{park.name}</h3>
      <button type="button" onClick={onClose} className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-sm font-bold text-slate-600" aria-label="Close">
        Close
      </button>
    </div>
    {park.accessLabel && (
      <p className="mt-2 inline-flex rounded-full border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-bold text-amber-950">{park.accessLabel}</p>
    )}
    <dl className="mt-2 space-y-1 text-sm text-slate-700">
      <div className="flex justify-between gap-3"><dt>Capacity</dt><dd className="font-semibold">{osmCapacityLabel(park.capacity)}</dd></div>
      <div className="flex justify-between gap-3"><dt>Price</dt><dd className="font-semibold text-right">{osmPriceLabel(park.fee)}</dd></div>
      <div className="flex justify-between gap-3"><dt>Spaces free</dt><dd className="font-semibold">{OSM_AVAILABILITY_LABEL}</dd></div>
    </dl>
    <p className="mt-2 text-xs leading-snug text-slate-500">
      OpenStreetMap car park. Not a live space count. Check the signs.{" "}
      <a className="font-semibold text-blue-700 underline" href={OSM_COPYRIGHT_URL} target="_blank" rel="noopener noreferrer">{OSM_COPYRIGHT}</a>
    </p>
  </article>
);
