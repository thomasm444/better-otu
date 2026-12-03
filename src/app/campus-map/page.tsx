import "leaflet/dist/leaflet.css";
import { Suspense } from "react";
import { CampusMapView } from "./campus-map-view";

export const metadata = {
  title: "Campus Map & Room Availability | Better OTU",
  description:
    "Interactive campus map and live room vacancy finder for Ontario Tech University.",
  alternates: {
    canonical: "/campus-map",
  },
};

export default function CampusMapPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-[calc(100dvh-var(--site-nav-height,2.75rem)-var(--site-footer-height,2.5rem))] w-full items-center justify-center bg-canvas text-sm font-medium text-ink-secondary">
          Loading campus map...
        </div>
      }
    >
      <CampusMapView />
    </Suspense>
  );
}
