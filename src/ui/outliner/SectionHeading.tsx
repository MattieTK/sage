import type { ReactNode } from 'react';
import type { Block } from '../../../shared/types';
import { app } from '../../client/app';
import { Illustration, useBand } from '../illustrations/Illustration';

type Choice = NonNullable<Block['illustration']>;

export function SectionHeading({ block, scene, readOnly, children }: { block: Block; scene: Choice; readOnly: boolean; children: ReactNode }) {
  const band = useBand(scene, block.text);
  const change = (value: Choice | null) => {
    const current = app.store.block(block.id);
    if (!readOnly && !app.readOnly.get() && current?.type === 'heading' && current.illustration !== value)
      app.ws.updateBlock(block.id, { illustration: value }, 'illustration:' + block.id);
  };
  return (
    <div className="section-band" {...band}>
      <div className="section-writing">{children}</div>
      <Illustration value={scene} title={block.text} onPick={readOnly ? undefined : change} />
    </div>
  );
}
