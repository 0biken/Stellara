import { ChildShell } from "@stellara/ui";

import { OfflineSync } from "../../components/child/offline-sync";

import type { ReactNode } from "react";

export default function ChildLayout({ children }: { children: ReactNode }) {
  return (
    <ChildShell>
      <OfflineSync />
      {children}
    </ChildShell>
  );
}
