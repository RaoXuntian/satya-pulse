"use client";

import { Button } from "@/components/ui/button";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return <section role="alert" className="rounded-xl border border-rose-200 bg-white p-8">
    <h1 className="text-xl font-semibold">This view is unavailable</h1>
    <p className="mt-3 text-sm text-muted-foreground">The view could not be rendered. No empty result or sample fallback is implied.</p>
    <Button className="mt-5" variant="outline" onClick={reset}>Try rendering again</Button>
  </section>;
}
