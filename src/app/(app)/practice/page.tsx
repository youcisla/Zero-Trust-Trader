import { Suspense } from "react";
import { PracticeDesk } from "@/components/PracticeDesk";

export const metadata = { title: "Practice replay · Zero-Trust Trader" };

export default function PracticePage() {
  return <Suspense fallback={<p role="status">Preparing practice replay…</p>}><PracticeDesk /></Suspense>;
}
