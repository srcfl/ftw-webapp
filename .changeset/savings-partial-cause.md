---
"ftw-webapp": patch
---

The savings say why a figure covers only part of the time. Since srcfl/ftw#2144 the box compares only the time it knew the home's use, so a day can be partial with every price in place. The line under the figure now says "The box knew home use for 62 % of the time.", "The box had prices for 80 % of the time." or "Home use and prices known 60 % of the time.", and the cost beside the saving is the bill over the same time. The simulator takes `?homeKnown=0.62` to show it.
