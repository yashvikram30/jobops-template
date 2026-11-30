import BoardView from "@/components/BoardView";
import { getBoard } from "@/lib/jobops";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string; open?: string }> }) {
  const { tab, open } = await searchParams;
  const board = await getBoard();
  const current = board.tabs.find((t) => t.key === tab) ?? board.tabs[0];
  return <BoardView tab={current} openId={open} />;
}
