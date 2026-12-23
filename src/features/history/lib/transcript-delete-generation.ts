import type { DatabaseSchema } from "@/lib/db/schema"

type Generations = DatabaseSchema["transcriptDeleteGenerations"]
const ALL = "all"

// A full clear removes every per-owner marker, so any remaining owner marker
// necessarily postdates the global one. These tokens never enter user exports.
export async function readDeleteGeneration(table: Generations, ownerHash: string) {
  const [owner, global] = await table.bulkGet([ownerHash, ALL])
  return (owner ?? global)?.generation
}

export async function markTranscriptDeletion(table: Generations, ownerHash?: string) {
  if (ownerHash === undefined) await table.clear()
  await table.put({ scope: ownerHash ?? ALL, generation: crypto.randomUUID() })
}
