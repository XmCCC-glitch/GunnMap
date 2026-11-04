import assert from 'node:assert/strict';
import {test} from 'node:test';
import {BoxGeometry,Group,Mesh,MeshStandardMaterial} from 'three';
import {createSelectionHighlighter} from '../../web/src/features/campus3d/selection-highlight.js';

test('whole-building and individual-classroom highlights stay independently selectable',()=>{
  const geometry=new BoxGeometry(1,1,1);
  const material=new MeshStandardMaterial({color:'#b4ced5'});
  const h=new Group(),g=new Group();
  const h1=new Mesh(geometry,material),h3=new Mesh(geometry,material),g1=new Mesh(geometry,material);
  h.add(h1,h3);g.add(g1);
  const highlight=createSelectionHighlighter();highlight.register('building-H',h);highlight.register('building-G',g);highlight.register('R049',h3);
  highlight.select('building-H');
  assert.notEqual(h1.material,material);assert.notEqual(h3.material,material);
  assert.equal(h1.material.color.getHexString(),'e89b45');
  assert.equal(h3.material.color.getHexString(),'e89b45');
  assert.equal(g1.material,material);assert.equal(material.color.getHexString(),'b4ced5');
  // A detailed model loaded later gets the same feedback as its placeholders.
  const detailed=new Group(),model=new Mesh(geometry,material);detailed.add(model);
  highlight.register('building-H',detailed);
  assert.equal(model.material.color.getHexString(),'e89b45');
  highlight.select('R049');
  assert.equal(h1.material,material);assert.equal(model.material,material);assert.equal(g1.material,material);
  assert.notEqual(h3.material,material);assert.equal(h3.material.color.getHexString(),'e89b45');
  highlight.select('building-G');
  assert.equal(h1.material,material);assert.equal(h3.material,material);assert.equal(model.material,material);
  assert.equal(g1.material.color.getHexString(),'e89b45');
  highlight.clear();assert.equal(g1.material,material);
  geometry.dispose();material.dispose();
});
