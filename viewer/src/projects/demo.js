import demo from '../../../examples/demo-house.json' with { type: 'json' };

export function createDemoProject() {
  return structuredClone(demo.project);
}

export function createDemoLayout() {
  return createDemoProject().layout;
}
