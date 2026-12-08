import { Button, Input } from "@nextui-org/react";
import { useState } from "react";
import { useStore } from "zustand";

import store, { setSeed } from "@/state/Context";

export const SeedInput: React.FC = () => {
  const currentSeed = useStore(store, (state) => state.seed);
  const [seed, setSeedText] = useState<string>(currentSeed.toString());

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const parsed = parseInt(seed);
    if (Number.isFinite(parsed)) setSeed(parsed);
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-row gap-2">
      <Input
        className="w-[50%]"
        size="sm"
        type="number"
        value={seed}
        onChange={(e) => setSeedText(e.target.value)}
      />
      <Button type="submit" size="sm" className="w-[50%]">
        Set Seed
      </Button>
    </form>
  );
};
