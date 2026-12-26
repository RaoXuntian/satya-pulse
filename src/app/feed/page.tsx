import { Suspense } from "react";
import { FeedPage } from "@/components/dashboard/feed";

export default function Page() {
  return (
    <Suspense fallback={null}>
      <FeedPage />
    </Suspense>
  );
}
