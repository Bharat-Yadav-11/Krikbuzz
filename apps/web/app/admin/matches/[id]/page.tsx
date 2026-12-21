import { notFound } from "next/navigation";
import { Simulate } from "./simulate";

export default async function AdminMatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[\w-]{1,80}$/.test(id)) notFound();
  return <section className="max-w-lg">
    <h1 className="text-3xl font-bold">Simulate match</h1>
    <p className="mt-2 text-muted">An administrator can add one delivery to the simulated match.</p>
    <Simulate matchId={id} />
  </section>;
}
