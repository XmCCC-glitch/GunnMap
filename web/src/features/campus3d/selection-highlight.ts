import { Color, Material, Mesh, Object3D } from 'three';

type TintMaterial = Material & {color?: Color; emissive?: Color; emissiveIntensity?: number};

/** Independently selectable room solids and whole-building groups. */
export function createSelectionHighlighter() {
  const roots = new Map<string, Set<Object3D>>();
  const originals = new Map<Mesh, Material | Material[]>();
  const tints = new Set<Material>();
  let selectedTarget: string | undefined;
  function tint(root: Object3D) {
    root.traverse(object => {
      if (!(object instanceof Mesh) || originals.has(object)) return;
      originals.set(object, object.material);
      const highlight = (source: Material) => {
        const material = source.clone() as TintMaterial;
        material.color?.set('#e89b45');
        material.emissive?.set('#693806');
        if (material.emissiveIntensity !== undefined) material.emissiveIntensity = 0.12;
        tints.add(material);
        return material;
      };
      object.material = Array.isArray(object.material) ? object.material.map(highlight) : highlight(object.material);
    });
  }
  function clear() {
    for (const [mesh, material] of originals) mesh.material = material;
    originals.clear();
    for (const material of tints) material.dispose();
    tints.clear();
    selectedTarget = undefined;
  }
  return {
    register(target: string, root: Object3D) {
      let targets = roots.get(target);
      if (!targets) {targets = new Set(); roots.set(target, targets);}
      targets.add(root);
      if (selectedTarget === target) tint(root);
    },
    select(target?: string) {
      clear();
      selectedTarget = target;
      if (target) for (const root of roots.get(target) ?? []) tint(root);
    },
    clear,
  };
}
