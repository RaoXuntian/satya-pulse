import { DetailPage } from "@/components/dashboard/detail";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <DetailPage id={id} />;
}
