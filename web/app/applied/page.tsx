import ListView from "@/components/ListView";
import { getApplied } from "@/lib/jobops";

export const dynamic = "force-dynamic";

export default async function Page() {
  const rows = await getApplied();
  return (
    <>
      <header className="pagehead"><h1>Applied</h1><p className="count">{rows.length} sent</p></header>
      <p className="hint">Everything that has gone out, newest first. Read from the tracker, never edited by hand.</p>
      <ListView rows={rows} kind="applied" />
    </>
  );
}
