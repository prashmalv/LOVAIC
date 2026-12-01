// Plain data module (no "use client") so server pages can pass these as props.
export interface GroundPreset {
  label: string;
  prompts: string[];
}
export interface GroundSample {
  label: string;
  url: string;
}

export const GROUND_SAMPLES: Record<string, GroundSample> = {
  garbage: { label: "Garbage heap", url: "/engine/garbage-delhi.jpg" },
  drain: { label: "Plastic in drain", url: "/engine/plastic-drain.jpg" },
  cow: { label: "Cattle & plastic", url: "/engine/cow-plastic.jpg" },
  helmets: { label: "Site workers", url: "/engine/workers-helmets.jpg" },
  roadcrew: { label: "Road crew", url: "/engine/road-crew.jpg" },
  quarry: { label: "Stone quarry", url: "/silicosis/site-quarry-dust.jpg" },
  kitchen: { label: "Kitchen crew", url: "/samples/kitchen.jpg" },
  counter: { label: "Billing counter", url: "/samples/counter.jpg" },
  crowd: { label: "Crowd / hall", url: "/samples/students-queue.jpg" },
  street: { label: "Street & bus", url: "/samples/bus-queue.jpg" },
  store: { label: "Store queue", url: "/samples/queue-store.jpg" },
};
