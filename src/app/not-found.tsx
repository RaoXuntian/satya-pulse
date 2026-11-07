import Link from "next/link";

export default function NotFound() {
  return <section className="rounded-xl border border-border bg-white p-8"><h1 className="text-2xl font-medium">This observation isn’t here.</h1><p className="mt-3 text-sm text-muted-foreground">The requested page was not found. This does not establish that the source content was deleted.</p><Link className="mt-5 inline-block rounded text-sm text-teal-800" href="/feed">Return to the feed →</Link></section>;
}
