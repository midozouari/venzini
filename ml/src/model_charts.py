"""The charts of notebooks 3 and 4, in the style of charts.py. Each function saves one PNG."""

import matplotlib.pyplot as plt

from charts import FUELS, GREY, MONTHS, NAVY, PETROL, WEEKDAYS, _finish, _litres, _pairs

GROUP_STYLE = {1: ("#7b4ea3", "o"), 2: ("#8b95a3", "s"), 3: ("#1f8a83", "^"), 4: ("#b8860b", "D")}


def _below(axis, columns, down=-0.12):
    axis.legend(ncol=columns, loc="upper center", bbox_to_anchor=(0.5, down))


def count_of_groups(tries, chosen):
    fig, axes = plt.subplots(1, 2, figsize=(12, 4.2))
    for ax, column, title in [(axes[0], "distance", "Elbow: distance inside the groups (lower is better)"),
                              (axes[1], "silhouette", "Silhouette score (higher is better)")]:  # fmt: skip
        ax.plot(tries.index, tries[column], color=NAVY, marker="o")
        ax.plot(chosen, tries[column][chosen], "o", color=PETROL, markersize=12, label=f"Chosen: {chosen} groups")
        ax.set_title(title)
        ax.set_xticks(tries.index)
        ax.set_xlabel("Number of groups")
        ax.set_ylim(0)
    axes[0].yaxis.set_major_formatter(lambda v, _: f"{v:,.0f}")
    axes[0].legend(loc="lower left")
    _finish(fig, "15_number_of_groups", "How many groups of areas?")


def map_of_groups(xy, groups, names, shown):
    fig, ax = plt.subplots(figsize=(10, 6))
    for number, name in names.items():
        color, marker = GROUP_STYLE[number]
        part = xy[(groups == number).to_numpy()]
        ax.scatter(part[:, 0], part[:, 1], s=42, color=color, marker=marker, edgecolor="white", label=f"{name} ({len(part)})")
    ax.grid(axis="both")
    ax.set_xlabel(f"First direction ({shown[0]:.0%} of the differences)")
    ax.set_ylabel(f"Second direction ({shown[1]:.0%})")
    _below(ax, 4, -0.1)
    _finish(fig, "16_area_map", "The 176 areas: near = they sell in the same way")


def group_profiles(areas, groups, names, labels, file, title):
    """One panel per group: its usual week or usual year, with the average of all the areas in grey."""
    fig, axes = plt.subplots(1, len(names), figsize=(13, 4), sharey=True)
    for ax, (number, name) in zip(axes, names.items()):
        for word, color in FUELS.values():
            columns = [f"{word} {label}" for label in labels]
            ax.plot(range(len(labels)), areas[columns].mean(), color="#b9c2d0", linestyle=(0, (4, 1.5)),
                    label="All areas" if word == "Petrol" else None)  # fmt: skip
            ax.plot(range(len(labels)), areas.loc[groups == number, columns].mean(), color=color, marker="o",
                    markersize=4, label=word)  # fmt: skip
        ax.axhline(1, color=GREY, linewidth=0.6)
        ax.set_title(name, fontsize=10.5)
        ax.set_xticks(range(len(labels)), [label[: 1 if len(labels) == 12 else 3] for label in labels], fontsize=8.5)
    axes[0].set_ylabel("1.00 = average day of the area")
    axes[0].set_xlabel(" ")  # room for the legend
    legend = axes[1].legend(*axes[0].get_legend_handles_labels(), ncol=3, loc="upper center", bbox_to_anchor=(1.03, -0.1))
    legend.set_in_layout(False)
    _finish(fig, file, title)


def group_week(areas, groups, names):
    group_profiles(areas, groups, names, WEEKDAYS, "17_group_week", "The usual week of each group")


def group_year(areas, groups, names):
    group_profiles(areas, groups, names, MONTHS, "18_group_year", "The usual year of each group")


def two_fuels(table, file, title, down=-0.16):
    """`table`: one row per forecast, columns P95 and DIESEL, MAPE."""
    fig, ax = plt.subplots(figsize=(11, 4.4))
    _pairs(ax, table[["P95", "DIESEL"]], [name.replace(" ", "\n", 1) for name in table.index], "{:.1f}")
    ax.set_ylabel("MAPE, %")
    _below(ax, 2, down)
    _finish(fig, file, title)


def compare_models(table):
    two_fuels(table, "19_models", "Error of each model, January to June 2025 (lower is better)")


def input_groups(change):
    """`change`: how many points of MAPE are lost (+) or won (-) without this group of inputs."""
    change = change.sort_values()
    fig, ax = plt.subplots(figsize=(10, 4))
    ax.barh(range(len(change)), change, height=0.6, color=[NAVY if v > 0 else GREY for v in change])
    room = change.abs().max() * 0.02
    for y, v in enumerate(change):
        ax.text(max(v, 0) + room, y, f"{v:+.2f}", va="center", fontsize=9)
    ax.axvline(0, color=NAVY, linewidth=1)
    ax.set_yticks(range(len(change)), change.index)
    ax.set_xlim(min(change.min() * 1.3, -room), change.max() * 1.12)
    ax.grid(axis="x")
    ax.grid(visible=False, axis="y")
    ax.set_xlabel("Points of MAPE added when the group is taken away")
    _finish(fig, "20_input_groups", "What each group of inputs brings")


def important_inputs(share, count=12):
    share = share.sort_values(ascending=False).head(count)[::-1]
    fig, ax = plt.subplots(figsize=(10, 4.8))
    ax.barh(range(len(share)), share, height=0.65, color=NAVY)
    for y, v in enumerate(share):
        ax.text(v + share.max() * 0.01, y, f"{v:.1f}", va="center", fontsize=9)
    ax.set_yticks(range(len(share)), share.index)
    ax.grid(axis="x")
    ax.grid(visible=False, axis="y")
    ax.set_xlabel("Share of the improvement that the trees owe to this input, %")
    _finish(fig, "21_important_inputs", "The most important inputs of the chosen model")


def error_by_days_ahead(model, reference):
    fig, ax = plt.subplots(figsize=(10, 4.2))
    for fuel, (name, color) in FUELS.items():
        ax.plot(model.index, model[fuel], color=color, marker="o", label=f"{name}, chosen model")
        ax.plot(reference.index, reference[fuel], color=color, alpha=0.5, linestyle=(0, (4, 1.5)),
                label=f"{name}, same weekday last week")  # fmt: skip
        for x, v in model[fuel].items():
            ax.annotate(f"{v:.1f}", (x, v), (0, 7 if fuel == "P95" else -15), textcoords="offset points",
                        ha="center", fontsize=8.5)  # fmt: skip
    ax.set_ylim(0)
    ax.set_xticks(model.index)
    ax.set_xlabel("Days ahead")
    ax.set_ylabel("MAPE, %")
    _below(ax, 4, -0.16)
    _finish(fig, "22_days_ahead", "Error by days ahead, 2025")


def one_area(days, title, file="23_one_area"):
    """Real sales, forecast and range of one area, day by day."""
    fig, axes = plt.subplots(2, 1, figsize=(12, 6.4), sharex=True)
    for ax, (fuel, (name, color)) in zip(axes, FUELS.items()):
        part = days[days["fuel_type_id"] == fuel].sort_values("target_day")
        ax.fill_between(part["target_day"], part["low"], part["high"], color=color, alpha=0.22, linewidth=0, label="Range (80%)")
        ax.plot(part["target_day"], part["middle"], color=color, label="Forecast")
        ax.plot(part["target_day"], part["sales"], "o", color=NAVY, markersize=3, label="Real sales")
        ax.set_title(name)
        ax.set_ylabel("Litres")
        ax.set_ylim(0)
        _litres(ax)
        ax.legend(ncol=3, loc="lower right", bbox_to_anchor=(1, 1))
    _finish(fig, file, title)
