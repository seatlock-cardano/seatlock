import { DETAILS_LIMITS } from "seatlock-off-chain";
import { useRef, useState } from "react";

import { findPlaces, locate, type Place, placeAt, type Point, round, useHere } from "../lib/geo";
import { text } from "../lib/input";
import { pinAt, showArea, townOf, type Where, whereProblem } from "../lib/where";
import { Choice, Field } from "./form";
import { PinMap } from "./map";
import { Icon, Spinner } from "./ui";

/** Where an event is: online, or a place found by its address or on a map. */
export function LocationField({
  value,
  onChange,
  tried,
}: {
  value: Where;
  onChange: (update: (where: Where) => Where) => void;
  tried: boolean;
}) {
  const here = useHere();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Place[] | null>(null);
  const [busy, setBusy] = useState<"" | "search" | "locate" | "name">("");
  const [note, setNote] = useState("");
  // Answers to an older question are dropped.
  const asked = useRef(0);

  const ask = async (what: typeof busy, work: (isLatest: () => boolean) => Promise<void>, problem: string) => {
    const turn = ++asked.current;
    const isLatest = () => turn === asked.current;
    setBusy(what);
    setNote("");
    try {
      await work(isLatest);
    } catch {
      if (isLatest()) setNote(problem);
    } finally {
      if (isLatest()) setBusy("");
    }
  };

  const search = () => {
    if (query.trim().length < 2) return;
    void ask(
      "search",
      async (isLatest) => {
        const places = await findPlaces(query);
        if (isLatest()) setFound(places);
      },
      "The map search isn’t answering. You can still tap the map, or just write the address.",
    );
  };

  const nameOf = async (point: Point, isLatest: () => boolean) => {
    onChange((where) => ({ ...where, pin: point, city: "", country: "" }));
    setFound(null);
    const place = await placeAt(point);
    if (isLatest()) onChange((where) => pinAt(where, place));
  };
  const pick = ({ lat, lon }: Point) => {
    const point = { lat: round(lat, 5), lon: round(lon, 5) };
    void ask(
      "name",
      (isLatest) => nameOf(point, isLatest),
      "The pin is set, but we couldn’t look up its address. Write it below.",
    );
  };
  const useMine = () =>
    void ask(
      "locate",
      async (isLatest) => {
        const point = await locate().catch(() => null);
        if (!isLatest()) return;
        if (point) pick(point);
        else setNote("Your browser isn’t sharing where you are. Search for the address instead.");
      },
      "",
    );
  const clear = () => {
    asked.current++;
    setBusy("");
    onChange((where) => ({
      ...where,
      pin: null,
      city: "",
      country: "",
      area: false,
      place: where.place === where.filled ? "" : where.place,
      filled: "",
    }));
  };

  const isOnline = value.kind === "online";
  const town = townOf(value);
  return (
    <div className="location">
      <Choice
        legend="Where is it?"
        name="where"
        value={value.kind}
        onChange={(kind) => onChange((where) => ({ ...where, kind }))}
        options={[
          { value: "venue", title: "In person", text: "Guests come to a place." },
          { value: "online", title: "Online", text: "Guests join from anywhere." },
        ]}
      />
      {!isOnline && (
        <>
          <ol className="numbered small map-steps">
            <li className={value.pin ? "done" : undefined}>
              Search for the venue, or tap “I’m there now” if you are.
            </li>
            <li>Zoom in and drag the pin onto the entrance guests should use.</li>
            <li>Write the address as guests should read it, below the map.</li>
          </ol>
          <div className="field">
            <label htmlFor="find">Find it on the map</label>
            <div className="find">
              <span className="search">
                <Icon name="search" />
                <input
                  id="find"
                  type="search"
                  placeholder="Venue, street or city"
                  autoComplete="off"
                  maxLength={150}
                  value={query}
                  onChange={({ target }) => setQuery(target.value)}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter") return;
                    // Enter looks for the place. It doesn't send the form.
                    event.preventDefault();
                    search();
                  }}
                />
              </span>
              <button type="button" onClick={search} disabled={busy === "search" || query.trim().length < 2}>
                {busy === "search" ? <Spinner /> : "Find"}
              </button>
            </div>
            <div role="status">
              {note && <p className="problem">{note}</p>}
              {found?.length === 0 && (
                <p className="quiet">Nothing found. Try fewer words, or tap the place on the map.</p>
              )}
            </div>
            {found !== null && found.length > 0 && (
              <ul className="found">
                {found.map((place) => (
                  <li key={`${place.lat},${place.lon}`}>
                    <button
                      type="button"
                      onClick={() => {
                        asked.current++;
                        setBusy("");
                        setFound(null);
                        onChange((where) => pinAt(where, place));
                      }}
                    >
                      <Icon name="pin" />
                      <span>
                        {place.name}
                        {place.country && <span className="quiet"> {place.country}</span>}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="field">
            <PinMap
              point={value.pin}
              area={value.area}
              near={here.point}
              onPick={pick}
              label="Map. Tap it to place the pin."
            />
            <div className="map-foot">
              <p className="quiet" role="status">
                {busy === "name"
                  ? "Looking up the address…"
                  : value.pin
                    ? `${town ? `Listed under ${town}. ` : ""}Is the pin on the entrance? Guests’ maps lead them to it. Drag it to move it.`
                    : "Tap the map to place a pin. People nearby will find your event more easily."}
              </p>
              {value.pin ? (
                <button type="button" className="text" onClick={clear}>
                  Remove pin
                </button>
              ) : (
                <button type="button" className="text" onClick={useMine} disabled={busy === "locate"}>
                  {busy === "locate" ? "Finding you…" : "I’m there now"}
                </button>
              )}
            </div>
          </div>
        </>
      )}
      <Field
        id="place"
        label={isOnline ? "How to join" : "Venue and address"}
        optional={isOnline}
        value={isOnline ? value.join : value.place}
        onChange={(text) => onChange((where) => ({ ...where, [isOnline ? "join" : "place"]: text }))}
        guard={text(DETAILS_LIMITS.place)}
        limit={DETAILS_LIMITS.place}
        problem={whereProblem(value)}
        tried={tried}
        hint={
          isOnline
            ? "Everyone can read this. Send a private meeting link to your guests yourself."
            : "What guests will read. Add a floor, a room or a landmark if it helps."
        }
        input={{ placeholder: isOnline ? "Zoom, YouTube, X Spaces…" : "Acacia Mall, Cooper Road, Kampala", autoComplete: "off" }}
      />
      {value.pin && !isOnline && (
        <label className="checkbox">
          <input
            type="checkbox"
            checked={value.area}
            onChange={({ target }) => onChange((where) => showArea(where, target.checked))}
          />
          <span>
            Show only the area, not the exact spot
            <span className="quiet"> For a home or a private place</span>
          </span>
        </label>
      )}
      {!isOnline && (
        <p className="quiet">
          <strong>Whatever you publish stays public for good</strong>, even if you change it later. Don’t
          give a home address.
        </p>
      )}
    </div>
  );
}
