---
"ftw-webapp": patch
---

Say what Core now says about a battery that gives less than asked because that is all it can do now: "Limited by the battery", "Limited by the inverter" when its grid headroom is gone, "At its usual limit" and "On standby", in the box's own words and tone. The two limits read calm; standby still asks for a look. A number Core does not send stays out of the sentence. The demo record holds all three, and `ftwSim.fault({ batteryControl })` lays a verdict over the demo battery's live row.
