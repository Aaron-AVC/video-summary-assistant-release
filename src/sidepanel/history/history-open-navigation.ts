import type { SidePanelTab } from "@/sidepanel/lib/sidepanel-ux"
import type { WorkspaceRestoredAnalysisIdentity } from "@/sidepanel/workspace/workspace-controller"

type OpenSavedHistoryOptions = {
  capturedTabSeq: number
  getCurrentTabSeq: () => number
  getActiveTab: () => SidePanelTab
  openSavedAnalysis: () => Promise<WorkspaceRestoredAnalysisIdentity | null>
  navigateToOverview: () => void
}

/**
 * Restores a saved analysis selected from the Records history list and moves
 * to Overview only when restore actually commits AND the user did not switch
 * tabs while the IndexedDB read was in flight.
 */
export async function openSavedHistoryAndNavigate({
  capturedTabSeq,
  getCurrentTabSeq,
  getActiveTab,
  openSavedAnalysis,
  navigateToOverview,
}: OpenSavedHistoryOptions): Promise<WorkspaceRestoredAnalysisIdentity | null> {
  const committed = await openSavedAnalysis()
  if (!committed) return null
  if (getCurrentTabSeq() !== capturedTabSeq) return committed
  if (getActiveTab() !== "search") return committed
  navigateToOverview()
  return committed
}
