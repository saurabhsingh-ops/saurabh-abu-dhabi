# Saurabh Singh — Abu Dhabi Digital Twin Prototype

Static research dashboard prepared for GitHub Pages. Publish this repository as `saurabh-abu-dhabi` and set Settings → Pages → Source to GitHub Actions. The deployment workflow publishes only the `site/` directory. No account credentials or API keys are bundled.

The live URL is assigned by GitHub after deployment. It will follow `https://saurabhsingh-ops.github.io/saurabh-abu-dhabi/`; the intended account is saurabhsingh-ops. This is a format example, not an existing deployment.

Open `site/index.html` for a local preview. Satellite basemap tiles need internet. Thermal values have approximately 1 km support, irrespective of imagery zoom or illustrative 3D buildings.

Online map periods: full-record mean, historical baseline, 2020 and 2024. Historical charts retain 2002–2024 and future scenarios retain RF, XGBoost and LightGBM. Future results are conditional on fixed landscape and an imposed climate-response assumption. Historical validation does not establish future accuracy. SAR is backscatter only; displacement is not available.

Scientific review and source details are bundled under `site/data/twin/`. Original local research archives are preserved separately.
