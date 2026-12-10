import type {ReactNode} from 'react';

// Historical selector names are a compatibility contract, not GUI implementations.
// All structure is rendered by React; original canvas/UI nodes are never reparented.
export const stageSurfaceClasses = {
  root: 'main-module_container_e3f56',
  outer: 'gandi_stage-wrapper_stage-wrapper_3k56F',
  canvasWrapper: 'gandi_stage-wrapper_stage-canvas-wrapper_n2Q5r',
  wrapper: 'gandi_stage_stage-wrapper_35Uar',
  stage: 'gandi_stage_stage_DTWo5',
  playerOnly: 'gandi_stage_playerOnly_1Q553',
  monitors: 'gandi_stage_monitor-wrapper_2hZ-i',
  monitorList: 'gandi_monitor-list_monitor-list_aXinQ',
  frames: 'gandi_stage_frame-wrapper_iYJos',
  frame: 'gandi_stage_frame_1-hsB',
  overlays: 'gandi_stage_stage-overlays_295lE',
  bottom: 'gandi_stage_stage-bottom-wrapper_fnczd',
  dragging: 'gandi_stage_dragging-sprite_2rRMx'
} as const;

export function StageSurface({enabled, canvas, overlays}: {enabled: boolean; canvas: ReactNode; overlays: ReactNode}) {
  if (!enabled) return <>{canvas}{overlays}</>;
  const names = stageSurfaceClasses;
  return <div className="bp-stage-compat-box">
    <div id="stage-canvas-wrapper" className={names.canvasWrapper}>
      <div className={names.wrapper}>
        <div className={`${names.stage} ${names.playerOnly} bp-stage-surface`} data-bp-stage-surface="">
          <div className="bp-stage-canvas-host">{canvas}</div>
          <div className={`${names.monitors} bp-stage-monitors`} data-bp-stage-monitors="">{overlays}</div>
          <div className={`${names.frames} bp-stage-frames`} aria-hidden="true"><div className={names.frame}/></div>
        </div>
        <div className={`${names.overlays} bp-stage-compat-overlays`}>
          <div className={`${names.bottom} bp-stage-bottom`}/>
          <canvas className={`${names.dragging} bp-stage-dragging`} width={0} height={0} aria-hidden="true"/>
        </div>
      </div>
    </div>
  </div>;
}
