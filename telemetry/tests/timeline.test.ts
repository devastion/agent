import { expect, test } from 'vite-plus/test';
import { RunTimeline } from '../src/timeline.ts';

test('keeps bounded active and recent operations with one terminal outcome', () => {
  const timeline = new RunTimeline();
  const read = timeline.start('read', 100);
  expect(timeline.snapshot()).toMatchObject({
    running: 1,
    rows: [
      { label: 'read', status: 'running', durationMs: expect.any(Number) },
    ],
  });
  read.finish('error', 45);
  read.finish('success', 12);
  expect(timeline.snapshot()).toMatchObject({
    running: 0,
    rows: [{ label: 'read', status: 'error', durationMs: 45 }],
  });

  const active = Array.from({ length: 129 }, (_, index) =>
    timeline.start(`active ${index}`),
  );
  expect(timeline.snapshot()).toMatchObject({ running: 128, dropped: 1 });
  for (const operation of active) {
    operation.finish('success');
  }
  expect(timeline.snapshot()).toMatchObject({ running: 0, dropped: 1 });
});

test('keeps at most 200 recent runs and stores bounded operation labels', () => {
  const timeline = new RunTimeline();
  const child = timeline.start('subagent (scout): run', 10);
  expect(timeline.snapshot().rows).toContainEqual(
    expect.objectContaining({
      label: 'subagent (scout): run',
      status: 'running',
    }),
  );
  child.finish('success', 8);
  for (let index = 0; index < 201; index++) {
    timeline.start(`run ${index}`).finish('success', 1);
  }
  const snapshot = timeline.snapshot();
  expect(snapshot.rows).toHaveLength(200);
  expect(snapshot.rows[0]).toMatchObject({
    label: 'run 200',
    status: 'success',
  });
  expect(snapshot.dropped).toBe(2);
});
