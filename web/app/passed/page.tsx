import ListView from "@/components/ListView";
import { getPassed } from "@/lib/jobops";

export const dynamic = "force-dynamic";

export default async function Page() {
  const rows = await getPassed();
  return (
    <>
      <header className="pagehead"><h1>Passed</h1><p className="count">{rows.length} passed</p></header>
      <p className="hint">Leads you passed on. Undo works as long as the line has not been edited since.</p>
      <ListView rows={rows} kind="passed" />
    </>
  );
}
