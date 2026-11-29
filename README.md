# The life of a hailstone

An interactive artwork for GEOL 106 (Assignment 3, hazard: hail). It follows one hailstone through a storm
like the one that crossed Calgary on 5 August 2024: carried up and down through the updraft, growing a layer of
ice on each trip, released when its terminal velocity passes the strongest updraft, and landing on a real
street in north-east Calgary. It ends on what the storm cost.

Svelte 5 + Vite + TypeScript + three.js, set in the portfolio's type (Hedvig Letters Serif, Radio Canada). The
picture is the storm at dusk, as it was over Calgary between 7:45 and 8:30 pm: a green-grey hail sky, the anvil
lit from underneath by the low sun in the west, the air drawn as streamlines that glow hotter the faster they
rise, the stone's path in ice, and the prairie below (the survey grid of mile sections and their quarter-section
fields, gravel section roads, shelterbelts, and the city where its buildings are) in the storm's shadow.

```bash
bun install
bun run dev      # http://localhost:5175
bun run check    # svelte-check
bun run build    # static site in dist/ (relative paths, so it deploys to any host or sub-path)
bun run tune     # runs the hailstone model headless across the whole updraft slider
```

Keys: **space** begin / pause, **→** next chapter, **R** restart, **F** 3× speed. Drag to turn the view. The
model runs at a fixed step, so every run with the same updraft is identical (useful for retakes).

## Where things live

- `src/lib/physics.ts`: every number and the model. Each constant is tagged `[observed]`, `[physical]` or
  `[modelled]`.
- `src/scene/stage.ts`: the three.js picture: the sky, the cloud and its lightning, the storm as streamlines,
  the stone and its path, the prairie and Calgary on the ground, the street it lands on.
- `src/ui/App.svelte`: chapters, captions, readouts, controls. `CrossSection.svelte`: the stone cut in half.
- `scripts/build-calgary.ts`: bakes `public/data/calgary.{json,bin}` from the City of Calgary's open data.
- `scripts/tune.ts`: the check that the Calgary run ends at 52 mm and that every updraft ends sensibly.

## What is real and what is modelled

**Observed, 5 August 2024** (sources in `physics.ts`): largest stone 52 mm; surface-based CAPE near 1,200 J/kg
and 20 m/s of 0-6 km shear (ERA5); a damage swath more than 120 km long and 12 km wide; C$3.25 billion in
insured losses, the costliest hailstorm in Canadian history; more than 130,000 claims; about 35,000 buildings
damaged by the Northern Hail Project's first survey.

- Northern Hail Project, Western University: <https://news.westernu.ca/2024/08/northern-hail-project-calgary-2024/>
- Hamilton, Brimelow and Eng, ECSS 2025: <https://meetingorganizer.copernicus.org/ECSS2025/ECSS2025-87.html>
- Eng et al., ECSS 2025: <https://meetingorganizer.copernicus.org/ECSS2025/ECSS2025-242.html>
- The Weather Network (IBC claims, NHP building survey): <https://www.theweathernetwork.com/en/news/weather/severe/august-5-2024-calgary-hailstorm-was-one-of-canadas-costliest-disasters>

**Physical**: g = 9.81 m/s², ice 900 kg/m³, drag coefficient 0.6, air density 1.07 kg/m³ at Calgary's elevation
falling off with height. Terminal velocity is the balance of weight and drag for a sphere,
v = √(4·g·D·ρice / (3·Cd·ρair)), and the stone grows by sweeping up supercooled water,
dD/dt = E·LWC·v / (2·ρice). Size classes are the real diameters of the coins and balls they are named for.

**Modelled** (plausible, not measured in that storm): the shape of the updraft and the circulation that
recycles the stone, the temperature profile (24 °C at the ground, 7 °C/km), cloud water (3 g/m³), and the
**43 m/s peak updraft**. No source reports an updraft speed; 43 m/s is the one that grows a 52 mm stone in
this model, and it sits under the 49 m/s ceiling that CAPE of 1,200 J/kg allows (√(2·CAPE)). Melting on the way
down is ignored. The damage thresholds are rules of thumb, not sharp limits. Inside the storm the stone is
drawn far larger than life; on the street it and the hail around it are at true size. The bruises on the roof and the
dents in the car are drawn about twice their real size, so they can be seen from where the camera stands.

**Global figure**: hail drives 50 to 80% of the roughly US$50 to 60 billion in insured losses from severe
storms each year (from the assignment proposal).

## Calgary on the ground

`public/data/` is baked by `scripts/build-calgary.ts` from data.calgary.ca (Open Government Licence - City of
Calgary): *3D Buildings - Citywide* (every footprint with ground and rooftop elevations), *Street Centreline*
and *Hydrology*.

- within 900 m of the landing spot: every building, footprint raised to its real height;
- across the city: every building at least 12 m tall the same way (downtown's towers included), every other
  building as a point, the main streets as lines, rivers and lakes as shapes.

The ground between is drawn, not mapped: the farmland follows the real Dominion Land Survey grid (mile-square
sections in quarters, roads on the section lines), but which crop is in which field is random. Where the city's
buildings are dense the ground turns to lawns, trees and pavement, from a density map the page bakes from those
building points when it loads.

The script picks the landing street itself: an east-west residential street in Skyview Ranch with a house on
its north side (Skyview Point Heath NE). That one house is replaced by the house in the picture; the car and
the canola bed are added. The storm's damage was in the north of the city and at the airport nearby, but
nothing here claims this particular street was hit by a 52 mm stone.

```bash
bun scripts/build-calgary.ts     # downloads are cached in scripts/.cache/
```
