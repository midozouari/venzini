"""The charts of notebooks 5 and 6, in the style of charts.py. Each function saves one PNG."""

import matplotlib.pyplot as plt
import numpy as np

from charts import FUELS, GREY, LABEL, NAVY, _finish, _pairs
from model_charts import _below

# One colour per forecast, the same in every chart.
FORECASTS = {
    "Same weekday last week": "#a9b2be",
    "Formula (fc-stat-1.0.0)": "#1f8a83",
    "Model (fc-ml-1.0.0)": NAVY,
    "Formula, version D": "#b8860b",
}


def two_fuels(table, file, title, down=-0.16):
    """`table`: one row per forecast, columns P95 and DIESEL, MAPE."""
    fig, ax = plt.subplots(figsize=(11, 4.4))
    _pairs(ax, table[["P95", "DIESEL"]], [name.replace(" ", "\n", 1) for name in table.index], "{:.1f}")
    ax.set_ylabel("MAPE, %")
    _below(ax, 2, down)
    _finish(fig, file, title)


def histogram(percent, about, file, title, edge=30):
    fig, axes = plt.subplots(1, 2, figsize=(12, 4), sharey=True)
    for ax, (fuel, (name, color)) in zip(axes, FUELS.items()):
        values = np.clip(percent[(about["fuel_type_id"] == fuel).to_numpy()], -edge, edge)
        ax.hist(values, bins=np.arange(-edge, edge + 1, 2), weights=np.full(len(values), 100 / len(values)), color=color, edgecolor="white", linewidth=0.5)
        ax.axvline(0, color=NAVY, linewidth=1)
        ax.set_title(name)
        ax.set_xlabel(f"Forecast minus real sales, % (the last bars: {edge}% or more)")
    axes[0].set_ylabel("Share of the forecasts, %")
    _finish(fig, file, title)


def by_month(errors, prices, file, title):
    """Above: the error of each forecast, month by month. Below: the pump price of the same months."""
    fig, (ax, low) = plt.subplots(2, 1, figsize=(11, 6.6), sharex=True, height_ratios=[1.6, 1])
    for name in errors.columns:
        ax.plot(range(len(errors)), errors[name], color=FORECASTS.get(name, GREY), marker="o", markersize=4, label=name,
                linestyle="-" if name in FORECASTS else (0, (4, 1.5)))  # fmt: skip
    ax.set_ylim(0)
    ax.set_ylabel("MAPE, %")
    ax.legend(ncol=2, loc="lower left", fontsize=8.5)
    for fuel, (name, color) in FUELS.items():
        low.plot(range(len(prices)), prices[fuel], color=color, marker="o", markersize=4, label=name)
    low.set_ylabel("Price, pence per litre")
    low.set_xticks(range(len(errors)), errors.index)
    low.legend(ncol=2, loc="upper left", fontsize=8.5)
    low.margins(y=0.25)
    _finish(fig, file, title)


def grouped_bars(table, colors, file, title, label, text="{:.1f}", size=(11, 4.6), down=-0.12):
    """One group of bars per row, one colour per column."""
    fig, ax = plt.subplots(figsize=size)
    width = 0.84 / len(table.columns)
    for i, name in enumerate(table.columns):
        x = np.arange(len(table)) + (i - (len(table.columns) - 1) / 2) * width
        ax.bar(x, table[name], width=width * 0.9, color=colors[i], label=name)
        for a, b in zip(x, table[name]):
            ax.text(a, b, text.format(b), ha="center", va="bottom", fontsize=8, color=NAVY)
    ax.set_xticks(range(len(table)), table.index)
    ax.set_ylim(0, table.to_numpy().max() * 1.12)
    ax.set_ylabel(label)
    _below(ax, len(table.columns), down)
    _finish(fig, file, title)


def lying_bars(table, colors, file, title, label="MAPE, %"):
    """The same, lying: for long names. The first row is at the top."""
    fig, ax = plt.subplots(figsize=(10, 0.55 * len(table) + 1.6))
    height = 0.8 / len(table.columns)
    for i, name in enumerate(table.columns):
        y = np.arange(len(table)) + (i - (len(table.columns) - 1) / 2) * height
        ax.barh(y, table[name], height=height * 0.9, color=colors[i], label=name)
        for a, b in zip(y, table[name]):
            ax.text(b, a, f" {b:.1f}", va="center", fontsize=8, color=NAVY)
    ax.set_yticks(range(len(table)), table.index)
    ax.invert_yaxis()
    ax.grid(axis="x")
    ax.grid(visible=False, axis="y")
    ax.set_xlim(0, table.to_numpy().max() * 1.1)
    ax.set_xlabel(label)
    if len(table.columns) > 1:
        ax.legend(ncol=len(table.columns), loc="lower right", bbox_to_anchor=(1, 1))
    _finish(fig, file, title)


def confusion(tables, file, title):
    """One 2 x 2 table per forecast. The colour is the share of the row: really busy, or not."""
    fig, axes = plt.subplots(1, len(tables), figsize=(3.4 * len(tables), 3.9))
    for ax, (name, t) in zip(axes, tables.items()):
        cells = np.array([
            [t["busy, and said busy"], t["busy, but not said"]],
            [t["not busy, but said busy"], t["not busy, and not said"]],
        ])  # fmt: skip
        share = cells / np.maximum(cells.sum(axis=1, keepdims=True), 1)
        ax.imshow(share, cmap="Blues", vmin=0, vmax=1.25)
        for i in range(2):
            for j in range(2):
                ax.text(j, i, f"{cells[i, j]:,}\n{share[i, j]:.0%}", ha="center", va="center", color="white" if share[i, j] > 0.7 else NAVY)
        ax.set_title(name, fontsize=10)
        ax.set_xticks([0, 1], ["said busy", "said not"])
        ax.set_yticks([0, 1], ["really\nbusy", "really\nnot"] if ax is axes[0] else ["", ""])
        ax.grid(visible=False)
    _finish(fig, file, title)


def confidence(table, file, title):
    """`table`: one row per group of confidence, columns `MAPE` and `inside the range`."""
    fig, axes = plt.subplots(1, 2, figsize=(12, 4))
    for ax, column, label in [(axes[0], "MAPE", "MAPE, %"), (axes[1], "inside the range", "Real sales inside the band, %")]:
        ax.bar(range(len(table)), table[column], width=0.6, color=FORECASTS["Formula (fc-stat-1.0.0)"])
        for x, v in enumerate(table[column]):
            ax.text(x, v, f"{v:.1f}", ha="center", va="bottom", fontsize=9, bbox=LABEL)
        ax.set_xticks(range(len(table)), table.index)
        ax.set_xlabel("Confidence of the formula, %")
        ax.set_ylabel(label)
    axes[1].axhline(80, color=NAVY, linewidth=1, linestyle=(0, (4, 1.5)))
    _finish(fig, file, title)
