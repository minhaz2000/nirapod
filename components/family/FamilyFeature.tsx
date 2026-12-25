import type { ReactNode } from 'react';
import type { FamilyFeatureId } from '@/lib/premium/family';

export type LiveFeature = Exclude<FamilyFeatureId, 'visit'>;

/** A feature's place in the hub (target of the feature cards; briefly highlighted). */
export default function Feature({ id, children }: { id: LiveFeature; children: ReactNode }) {
  return (
    <div
      id={`family-feature-${id}`}
      className="scroll-mt-20 space-y-3 rounded-2xl transition-shadow data-[highlight=true]:ring-4 data-[highlight=true]:ring-teal-600"
    >
      {children}
    </div>
  );
}
