import { NextUIProvider } from "@nextui-org/react";
import { Panel, PanelGroup, PanelResizeHandle } from "react-resizable-panels";

import "../styles/app.css";
import { Canvas } from "./Canvas";
import { ClimateProgress } from "./ClimateProgress";
import { Footer } from "./footer/Footer";
import { InfoPanel } from "./panels/InfoPanel";
import { MapModePanel } from "./panels/MapModePanel";
import { WebGPUWarning } from "./WebGPUWarning";
import { WelcomeModal } from "./WelcomeModal";
import { Home } from "../views/Home";

const Handle = () => <PanelResizeHandle className="w-1 bg-dark hover:bg-primary/50" />;

/** Wrapper for the entire application. */
export function App() {
  return (
    <NextUIProvider>
      <div className="drag-region fixed w-full h-[32px] border-b border-dark bg-background"></div>
      <div className="fixed inset-0 top-[32px] flex bg-gradient-to-t from-[#1E201A] to-[#282A23]">
        <PanelGroup direction="horizontal">
          <Panel defaultSize={18} minSize={12} collapsible order={0}>
            <MapModePanel />
          </Panel>
          <Handle />
          <Panel defaultSize={64} order={1}>
            <div className="relative h-full w-full bg-dark">
              <Canvas>
                <Home />
              </Canvas>
              <ClimateProgress />
              <Footer />
            </div>
          </Panel>
          <Handle />
          <Panel defaultSize={18} minSize={12} collapsible order={2}>
            <InfoPanel />
          </Panel>
        </PanelGroup>
      </div>
      <WelcomeModal />
      <WebGPUWarning />
    </NextUIProvider>
  );
}
