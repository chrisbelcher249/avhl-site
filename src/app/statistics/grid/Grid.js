"use client";
import logos from "./logos.json";
import { useEffect, useRef } from "react";
import data from "./players.json";
import { mount } from "./game";

export default function Grid({ snapshots }) {
  const root = useRef(null);
  useEffect(() => mount(root.current, {...data, logos, snapshots}), [snapshots]);
  return <main className="avgrid" ref={root} />;
}
