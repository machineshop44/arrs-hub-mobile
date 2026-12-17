import type { ReactNode } from "react";

/** Keeps a panel mounted while hidden so back/reopen preserves local state. */
export function KeepAliveHost({
  show,
  children,
}: {
  show: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={show ? "panel-host" : "panel-host-hidden"}
      hidden={!show}
      aria-hidden={!show}
    >
      {children}
    </div>
  );
}
