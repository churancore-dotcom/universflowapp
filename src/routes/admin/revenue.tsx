import { createFileRoute } from "@tanstack/react-router";
import RevenueInsights from "@/pages/admin/RevenueInsights";

export const Route = createFileRoute("/admin/revenue")({
  component: RevenueInsights,
  head: () => ({ meta: [
    { title: 'Revenue Insights | UniversFlow Admin' },
    { name: 'description', content: 'UniversFlow payment revenue, subscription metrics and INR/USD reporting.' },
    { property: 'og:title', content: 'Revenue Insights | UniversFlow Admin' },
    { property: 'og:description', content: 'UniversFlow payment revenue and subscription insights with current currency conversion.' },
    { property: 'og:type', content: 'website' },
    { name: 'twitter:card', content: 'summary' },
  ] }),
});
