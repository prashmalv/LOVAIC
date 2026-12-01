import { redirect } from "next/navigation";

// Old showcase URL — kept so previously shared links still work.
export default function LegacyShowcaseRedirect() {
  redirect("/enterprise/qsr");
}
