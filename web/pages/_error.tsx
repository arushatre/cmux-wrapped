// Next.js runs this first when a route throws, which also sets "no-store". A database failure is sent from here as a 503, anything else from pages/500.tsx.
import type { NextPageContext } from "next";
import Unavailable from "./500.tsx";

export default function Failed() { return <Unavailable />; }

Failed.getInitialProps = ({ res, err }: NextPageContext) => {
  if (res && err?.name === "DbError") res.statusCode = 503;
  return {};
};
