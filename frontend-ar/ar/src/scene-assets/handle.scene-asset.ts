import {
  BoxGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
} from '@iwsdk/core';

/**
 * Builds a parentless XR grab handle bar placed below the chatbot dock so the
 * user can grab and reposition the chatbot dialog without blocking UI clicks.
 */
export function createDialogHandlePrototype(): Group {
  const root = new Group();
  root.name = 'dialog-handle-prototype';

  const outerMat = new MeshStandardMaterial({
    color: 0x192c36,
    roughness: 0.55,
    metalness: 0.1,
  });

  const gripMat = new MeshStandardMaterial({
    color: 0x17665e,
    roughness: 0.4,
    metalness: 0.05,
  });

  const bar = new Mesh(new BoxGeometry(0.28, 0.026, 0.018), outerMat);
  bar.name = 'dialog-handle-bar';
  root.add(bar);

  const grip = new Mesh(new BoxGeometry(0.14, 0.01, 0.021), gripMat);
  grip.name = 'dialog-handle-grip';
  root.add(grip);

  return root;
}
