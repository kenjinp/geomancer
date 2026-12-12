import {
  Button,
  Link,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
} from "@nextui-org/react";

import { useEffect, useState } from "react";
import { workspaceReady } from "../startup";
import { Footer } from "./footer/Footer";

export function WelcomeModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void workspaceReady.then(() => setReady(true));
  }, []);
  return (
    <Modal
      isOpen={ready && isOpen}
      onClose={onClose}
      scrollBehavior="inside"
      placement="center"
      size="lg"
      backdrop="blur"
      classNames={{ closeButton: "frame-close" }}
    >
      <ModalContent className="guide bg-background text-foreground">
        <ModalHeader className="guide-cover">
          <span>Geomancer</span>
        </ModalHeader>
        <ModalBody className="guide-body gap-4 py-5 text-foreground">
          <p>
            The planet starts paused. Press <kbd>Space</kbd> to pause or resume, and <kbd>→</kbd> to
            advance one step.
          </p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-3">
            <dt className="font-semibold text-primary-200">Orbit</dt>
            <dd>Drag to rotate the globe and scroll to zoom.</dd>
            <dt className="font-semibold text-primary-200">Inspect</dt>
            <dd>
              In Orbit, hover for a quick reading. Click a tile to pin it, then open Inspect for the
              rock column. Click the same tile again to release it.
            </dd>
            <dt className="font-semibold text-primary-200">Maps</dt>
            <dd>
              The first group covers geology and the second covers climate. Open Key to read the map
              and highlight legend entries.
            </dd>
            <dt className="font-semibold text-primary-200">World</dt>
            <dd>
              Changing the starting map, seed or roughness resets the simulation. Press Start to run
              it again.
            </dd>
          </dl>
          <Footer />
        </ModalBody>
        <ModalFooter className="items-center justify-between border-t border-white/15">
          <Link
            isExternal
            href="https://bsky.app/profile/kenny.wtf"
            className="text-sm text-primary-200"
          >
            Updates on Bluesky
          </Link>
          <Button className="bg-primary-200 font-semibold text-dark" onPress={onClose}>
            Explore
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
