"use client";
import logos from "./logos.json";
import { useEffect, useRef } from "react";
import data from "./players.json";
import { mount } from "./game";

export default function Grid() {
  const root = useRef(null);
  useEffect(() => mount(root.current, {...data, logos}), []);
  return <main className="avgrid" ref={root} />;
}
