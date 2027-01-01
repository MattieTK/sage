import type { ReactNode } from 'react';
import { booking } from './sample';
import { Valley } from './Valley';

const icon = (name: string) => <i aria-hidden="true" className={'ti ti-' + name} />;

// The morning after the story at the top of the page: the suggestion was accepted and the list is done.
export function Closing({ children }: { children: ReactNode }) {
  return <section className="hm-closing" id="start">
    <Valley />
    <div className="hm-closing-copy">
      <h2>Start with <em>one line.</em></h2>
      <p>Write down what’s on your mind today. You can link it, plan it or hand it to an agent later.</p>
      {children}
    </div>
    <div className="hm-finished" aria-hidden="true">
      <div className="hm-journal-title">Tuesday, 9 June</div>
      <div className="hm-lines">
        <div>{icon('square-check-filled')}<s>Book {booking.suggested} for the {booking.page}</s></div>
        <div>{icon('square-check-filled')}<s>Pick a discussion host</s></div>
        <div>{icon('point')} Lunch outside with Maya</div>
      </div>
    </div>
  </section>;
}
