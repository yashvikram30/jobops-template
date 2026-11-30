import IdeasView from "@/components/IdeasView";
import { getIdeas } from "@/lib/jobops";

export const dynamic = "force-dynamic";

export default async function Page() {
  const ideas = await getIdeas(true);
  return <IdeasView ideas={ideas} today={new Date().toLocaleDateString("en-CA")} />;
}
