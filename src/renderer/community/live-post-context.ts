import React, { useContext } from "react";
import type { LivePostBus } from "./live-feed.ts";

export const LivePostBusContext = React.createContext<LivePostBus | null>(null);

export function useLivePostBus(): LivePostBus | null {
  return useContext(LivePostBusContext);
}
