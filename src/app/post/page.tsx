import { Suspense } from "react";
import { PostDetailPage } from "@/components/dashboard/detail";

export default function Page() {
  return (
    <Suspense fallback={null}>
      <PostDetailPage />
    </Suspense>
  );
}
