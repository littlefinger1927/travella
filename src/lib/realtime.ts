import { useEffect } from "react";
import { supabase } from "./supabase";

/**
 * Calls `onChange` (debounced) whenever any row changes in the given tables.
 * Row-level security still applies, so a subscriber only hears about rows they may read.
 * Pass a module-level constant for `tables` and a stable `onChange` (useCallback).
 */
export function useRealtimeRefresh(channelName: string, tables: readonly string[], onChange: () => void) {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const fire = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(onChange, 200);
    };
    const channel = supabase.channel(channelName);
    for (const table of tables) {
      channel.on("postgres_changes", { event: "*", schema: "public", table }, fire);
    }
    channel.subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [channelName, tables, onChange]);
}
