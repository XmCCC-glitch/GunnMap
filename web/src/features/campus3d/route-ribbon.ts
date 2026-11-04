import { BufferGeometry, Float32BufferAttribute } from 'three';
import type { MapPoint } from '../../../../src/domain/campus-model.js';

/** A closed rectangular ribbon, including top, sides, bottom and end caps. */
export function routeRibbonGeometry(input: MapPoint[], width: number, height: number, elevation = 3): BufferGeometry {
  const points=input.filter((point,index)=>!index||Math.hypot(point[0]-input[index-1][0],point[1]-input[index-1][1])>0.001);
  if(points.length<2||width<=0||height<=0)throw new Error('A route ribbon needs two distinct points and positive dimensions.');
  const positions:number[]=[], indices:number[]=[];
  points.forEach(([x,z],index)=>{
    const before=points[Math.max(0,index-1)], after=points[Math.min(points.length-1,index+1)];
    const direction=(a:MapPoint,b:MapPoint)=>{const length=Math.hypot(b[0]-a[0],b[1]-a[1]);return [(b[0]-a[0])/length,(b[1]-a[1])/length];};
    const previous=index?direction(before,points[index]):direction(points[index],after);
    const next=index<points.length-1?direction(points[index],after):previous;
    let nx=-previous[1]-next[1], nz=previous[0]+next[0];
    const length=Math.hypot(nx,nz);
    if(length<0.001){nx=-next[1];nz=next[0];}else{nx/=length;nz/=length;}
    const extent=Math.min(width, width/2/Math.max(0.5,nx*-next[1]+nz*next[0]));
    const left=[x+nx*extent-1224,z+nz*extent-792], right=[x-nx*extent-1224,z-nz*extent-792];
    positions.push(left[0],elevation+height,left[1],right[0],elevation+height,right[1],left[0],elevation,left[1],right[0],elevation,right[1]);
    if(index){
      const a=(index-1)*4,b=index*4;
      indices.push(a,b,a+1,a+1,b,b+1); // top
      indices.push(a+2,a+3,b+2,a+3,b+3,b+2); // underside
      indices.push(a,a+2,b,a+2,b+2,b); // left wall
      indices.push(a+1,b+1,a+3,a+3,b+1,b+3); // right wall
    }
  });
  const end=(points.length-1)*4;
  indices.push(0,1,2,1,3,2,end,end+2,end+1,end+1,end+2,end+3);
  const geometry=new BufferGeometry();geometry.setAttribute('position',new Float32BufferAttribute(positions,3));geometry.setIndex(indices);geometry.computeVertexNormals();return geometry;
}
