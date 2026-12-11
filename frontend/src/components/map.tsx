import { type ComponentProps, lazy, Suspense } from "react";

// Maps, loaded when one is shown.

const load = () => import("./map-view");
const LazyPinMap = lazy(() => load().then(({ PinMap }) => ({ default: PinMap })));
const LazyEventsMap = lazy(() => load().then(({ EventsMap }) => ({ default: EventsMap })));

export const PinMap = (props: ComponentProps<typeof LazyPinMap>) => (
  <Suspense fallback={<i className={`bone map ${props.onPick ? "picker" : ""}`} />}>
    <LazyPinMap {...props} />
  </Suspense>
);

export const EventsMap = (props: ComponentProps<typeof LazyEventsMap>) => (
  <Suspense fallback={<i className="bone map tall" />}>
    <LazyEventsMap {...props} />
  </Suspense>
);
