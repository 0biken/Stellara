"use client";

import { formatMessage as m } from "@stellara/i18n";
import { Button } from "@stellara/ui";
import { useEffect, useState } from "react";

import { getOfflineDb } from "../../lib/offline/db";
import { hasOfflineSet, savePack } from "../../lib/offline/pack-practice";
import { PackBudgetError } from "../../lib/offline/packs";

import type { LearningApi } from "../../lib/learning";

type State = "idle" | "saving" | "saved" | "noSpace" | "unavailable";

/**
 * Downloads a pack only when asked: building one puts its answers on the phone,
 * so the server counts those questions at low confidence from then on (02 §3.4).
 */
export function SaveOffline({
  api,
  childId,
  topic,
}: {
  api: LearningApi;
  childId: string;
  topic: { id: string; title: string };
}) {
  const [state, setState] = useState<State>("idle");

  useEffect(() => {
    hasOfflineSet(getOfflineDb(), childId, topic.id).then(
      (ready) => ready && setState("saved"),
      () => {},
    );
  }, [childId, topic.id]);

  if (!api.downloadPack) return null;

  const save = async () => {
    setState("saving");
    try {
      await savePack(api, getOfflineDb(), topic);
      setState("saved");
    } catch (error) {
      setState(error instanceof PackBudgetError ? "noSpace" : "unavailable");
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <p role="status" className="m-0 text-[15px] text-muted empty:hidden">
        {state === "saved" && m("offlinePack.saved")}
        {state === "noSpace" && m("offlinePack.noSpace")}
        {state === "unavailable" && m("offlinePack.unavailable")}
      </p>
      {state !== "saved" && (
        <Button
          variant="quiet"
          size="child"
          loading={state === "saving"}
          loadingLabel={m("offlinePack.saving")}
          onClick={() => void save()}
        >
          {m("offlinePack.save")}
        </Button>
      )}
    </div>
  );
}
