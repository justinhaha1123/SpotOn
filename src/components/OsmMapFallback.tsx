import React, { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { OnStreetBay, ParkingFacility } from "../types";
import type { DriverReportSummary } from "../server/reports/logic";
import { carParkSpaceLabel } from "../server/occupancy";
import { OsmCarParkCard, OsmCopyright, useOsmViewport } from "./OsmCarParkLayer";
import type { OsmBBox, OsmParkingFeature } from "../server/osmCatalogue";

interface OsmMapFallbackProps {
  facilities: ParkingFacility[];
  onStreetBays: OnStreetBay[];
  showOnStreet: boolean;
  selectedFacility: ParkingFacility | null;
  selectedOnStreetId: string | null;
  onSelectFacility: (facility: ParkingFacility) => void;
  onSelectOnStreet: (bay: OnStreetBay) => void;
  userLocation: { lat: number; lng: number } | null;
  routeCoordinates: [number, number][] | null;
  positionLabel?: string;
  driverReports?: Record<string, DriverReportSummary>;
  carFocus?: { lat: number; lng: number; token: number } | null;
}

function availabilityDot(facility: ParkingFacility): string {
  const spaces = carParkSpaceLabel(facility);
  if (spaces.kind === "count") {
    if (spaces.spaces <= 0) return "#e11d48";
    if (spaces.spaces <= 10) return "#d97706";
    return "#059669";
  }
  return "#94a3b8";
}

export const OsmMapFallback: React.FC<OsmMapFallbackProps> = ({
  facilities,
  onStreetBays,
  showOnStreet,
  selectedFacility,
  selectedOnStreetId,
  onSelectFacility,
  onSelectOnStreet,
  userLocation,
  routeCoordinates,
  positionLabel = "Map centre, not your location",
  driverReports = {},
  carFocus,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const osmLayerRef = useRef<L.LayerGroup | null>(null);
  const [osmBounds, setOsmBounds] = useState<OsmBBox | null>(null);
  const [selectedOsmPark, setSelectedOsmPark] = useState<OsmParkingFeature | null>(null);
  const osmView = useOsmViewport(osmBounds);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;
    const center = userLocation ?? { lat: 51.5115, lng: -0.128 };
    const map = L.map(el, { zoomControl: true }).setView([center.lat, center.lng], 14);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    osmLayerRef.current = L.layerGroup().addTo(map);
    map.on("moveend", () => {
      const bounds = map.getBounds();
      setOsmBounds({
        south: bounds.getSouth(),
        west: bounds.getWest(),
        north: bounds.getNorth(),
        east: bounds.getEast(),
      });
    });
    map.fire("moveend");
    mapRef.current = map;
    const timer = window.setTimeout(() => map.invalidateSize(), 200);
    return () => {
      window.clearTimeout(timer);
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
      osmLayerRef.current = null;
    };
    // Map instance is created once. Marker updates are a separate effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerRef.current;
    if (!map || !group) return;
    group.clearLayers();

    if (userLocation) {
      L.circleMarker([userLocation.lat, userLocation.lng], {
        radius: 8,
        color: "#ffffff",
        weight: 2,
        fillColor: "#2563eb",
        fillOpacity: 1,
      }).bindTooltip(positionLabel).addTo(group);
    }

    if (routeCoordinates && routeCoordinates.length > 1) {
      L.polyline(routeCoordinates, { color: "#2563eb", weight: 5, opacity: 0.85 }).addTo(group);
    }

    for (const facility of facilities) {
      const selected = selectedFacility?.id === facility.id;
      const report = driverReports[facility.id];
      const marker = L.circleMarker([facility.lat, facility.lng], {
        radius: selected ? 11 : 8,
        color: report ? "#0f172a" : "#ffffff",
        weight: report ? 3 : 2,
        fillColor: report
          ? report.status === "spaces_available"
            ? "#059669"
            : report.status === "filling_up"
              ? "#d97706"
              : report.status === "full"
                ? "#e11d48"
                : "#64748b"
          : availabilityDot(facility),
        fillOpacity: report?.faded ? 0.45 : 0.95,
      });
      const spacesLabel = carParkSpaceLabel(facility);
      const spaces =
        spacesLabel.kind === "unavailable"
          ? spacesLabel.text
          : spacesLabel.kind === "count"
            ? `${spacesLabel.spaces} free (TfL live)`
            : "No live space count";
      marker.bindTooltip(`${facility.name} — ${report ? report.text : spaces}`, { direction: "top" });
      marker.on("click", () => onSelectFacility(facility));
      marker.addTo(group);
    }

    if (showOnStreet) {
      for (const bay of onStreetBays) {
        const selected = selectedOnStreetId === bay.id;
        if (bay.path && bay.path.length >= 2) {
          const line = L.polyline(
            bay.path.map((point) => [point.lat, point.lng] as [number, number]),
            {
              color: bay.suspended ? "#be123c" : selected ? "#0f766e" : "#5eead4",
              weight: selected ? 6 : 4,
              opacity: 0.9,
            }
          );
          line.bindTooltip(`${bay.roadName} — restriction, not free spaces`, { direction: "top" });
          line.on("click", () => onSelectOnStreet(bay));
          line.addTo(group);
        }
        const marker = L.circleMarker([bay.lat, bay.lng], {
          radius: selected ? 7 : 5,
          color: bay.suspended ? "#9f1239" : "#0f766e",
          weight: selected ? 3 : 1,
          fillColor: bay.suspended ? "#fda4af" : "#99f6e4",
          fillOpacity: 0.9,
        });
        marker.bindTooltip(
          `${bay.roadName} — ${bay.suspended ? "suspended today, " : ""}restriction, not free spaces`,
          { direction: "top" }
        );
        marker.on("click", () => onSelectOnStreet(bay));
        marker.addTo(group);
      }
    }
  }, [
    facilities,
    onStreetBays,
    showOnStreet,
    selectedFacility,
    selectedOnStreetId,
    onSelectFacility,
    onSelectOnStreet,
    userLocation,
    routeCoordinates,
    positionLabel,
    driverReports,
  ]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (selectedFacility) {
      map.panTo([selectedFacility.lat, selectedFacility.lng]);
      return;
    }
    const bay = onStreetBays.find((item) => item.id === selectedOnStreetId);
    if (bay) map.panTo([bay.lat, bay.lng]);
  }, [selectedFacility, selectedOnStreetId, onStreetBays]);

  useEffect(() => {
    const group = osmLayerRef.current;
    if (!group) return;
    group.clearLayers();
    for (const park of osmView?.parks ?? []) {
      const selected = selectedOsmPark?.id === park.id;
      const marker = L.circleMarker([park.lat, park.lng], {
        radius: selected ? 8 : 5,
        color: "#ffffff",
        weight: 2,
        fillColor: park.accessLabel ? "#f59e0b" : "#334155",
        fillOpacity: 0.95,
      });
      marker.bindTooltip(park.accessLabel ? `${park.name} — ${park.accessLabel}` : park.name, { direction: "top" });
      marker.on("click", () => setSelectedOsmPark(park));
      marker.addTo(group);
    }
    for (const cluster of osmView?.clusters ?? []) {
      const marker = L.circleMarker([cluster.lat, cluster.lng], {
        radius: 14,
        color: "#ffffff",
        weight: 2,
        fillColor: "#0f172a",
        fillOpacity: 0.92,
      });
      marker.bindTooltip(`${cluster.count} OpenStreetMap car parks`, { direction: "top" });
      marker.on("click", () => {
        const map = mapRef.current;
        if (!map) return;
        map.setView([cluster.lat, cluster.lng], Math.min(map.getZoom() + 2, 17));
      });
      marker.addTo(group);
    }
  }, [osmView, selectedOsmPark]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !carFocus) return;
    map.setView([carFocus.lat, carFocus.lng], Math.max(map.getZoom(), 17));
  }, [carFocus]);

  return (
    <div className="absolute inset-0 z-0">
      <div ref={containerRef} className="absolute inset-0" role="application" aria-label="OpenStreetMap of parking locations" />
      <div className="absolute bottom-2 left-2 z-[500] flex max-w-[calc(100%-1rem)] pointer-events-none">
        <OsmCopyright />
      </div>
      {selectedOsmPark && <OsmCarParkCard park={selectedOsmPark} onClose={() => setSelectedOsmPark(null)} />}
    </div>
  );
};
