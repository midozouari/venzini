"""All the charts, in one style. Each function returns numbers for the report and saves one PNG."""

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from matplotlib.colors import LinearSegmentedColormap

from paths import CHARTS
from periods import PANIC

NAVY, DIESEL, PETROL, GREY, GRID = "#021C45", "#2a5caa", "#d9782d", "#5f6b7a", "#e6e9ee"
FUELS = {"P95": ("Petrol", PETROL), "DIESEL": ("Diesel", DIESEL)}
WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
LABEL = {"facecolor": "white", "edgecolor": "none", "pad": 0.6}  # keeps a value readable on a line
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

plt.rcParams.update(
    {
        "figure.facecolor": "white", "axes.facecolor": "white", "savefig.facecolor": "white",
        "font.size": 10, "text.color": NAVY, "axes.labelcolor": GREY, "xtick.color": GREY, "ytick.color": GREY,
        "axes.titlecolor": NAVY, "axes.titlesize": 12, "axes.titleweight": "bold", "axes.titlelocation": "left",
        "axes.spines.top": False, "axes.spines.right": False, "axes.spines.left": False, "axes.edgecolor": "#c3cad4",
        "axes.grid": True, "axes.grid.axis": "y", "grid.color": GRID, "axes.axisbelow": True,
        "xtick.major.size": 0, "ytick.major.size": 0, "lines.linewidth": 1.8, "legend.frameon": False,
    }
)  # fmt: skip


def _finish(fig, name, title):
    fig.suptitle(title, x=0.01, ha="left", color=NAVY, fontsize=14, fontweight="bold")
    fig.tight_layout()
    CHARTS.mkdir(parents=True, exist_ok=True)
    fig.savefig(CHARTS / f"{name}.png", dpi=130, metadata={"Software": None})
    plt.show()
    plt.close(fig)


def _litres(axis):
    axis.yaxis.set_major_formatter(lambda v, _: f"{v:,.0f}")


def _pairs(axis, table, labels, text="{:.2f}"):
    """Two bars (petrol, diesel) per group, with their values."""
    for i, (fuel, (name, color)) in enumerate(FUELS.items()):
        x = np.arange(len(table)) + (i - 0.5) * 0.4
        axis.bar(x, table[fuel], width=0.36, color=color, label=name)
        for a, b in zip(x, table[fuel]):
            axis.text(a, b, text.format(b), ha="center", va="bottom", fontsize=8, color=NAVY, bbox=LABEL)
    axis.set_xticks(range(len(table)), labels)
    axis.set_ylim(0, table.to_numpy().max() * 1.12)


def _by_fuel(uk, key, column="sales"):
    return uk.pivot_table(index=key, columns="fuel_type_id", values=column, aggfunc="mean", observed=True)


def normal_days(uk):
    """Full years 2022 to 2025, without the marked days and without holidays."""
    marked = uk["is_lockdown"] | uk["is_fuel_panic"] | uk["is_christmas_new_year"] | uk["is_other_unusual"]
    return uk[uk["date"].dt.year.between(2022, 2025) & ~marked & ~uk["is_holiday"]]


def sales_over_time(uk):
    daily = _by_fuel(uk, "date")
    fig, ax = plt.subplots(figsize=(11, 4.8))
    for fuel, (name, color) in FUELS.items():
        ax.plot(daily.index, daily[fuel].rolling(7, center=True).mean(), color=color, label=name)
    top = daily.rolling(7, center=True).mean().max().max() * 1.12
    england = uk[(uk["nation"] == "England") & uk["is_lockdown"]]["date"].drop_duplicates().sort_values()
    blocks = england.groupby((england.diff() > pd.Timedelta(days=1)).cumsum()).agg(["min", "max"])
    for i, (a, b) in enumerate(blocks.itertuples(index=False)):
        ax.axvspan(a, b, color="#dfe4ec", zorder=0, label="Lockdown (England)" if i == 0 else None)
    ax.axvspan(*map(pd.Timestamp, PANIC), color="#f3cfae", zorder=0, label="Fuel panic")
    for i, year in enumerate(range(2020, 2026)):
        ax.axvspan(
            pd.Timestamp(year, 12, 24), pd.Timestamp(year + 1, 1, 2), color="#b9c2d0", zorder=0,
            label="Christmas and New Year" if i == 0 else None,
        )  # fmt: skip
    ax.set_ylim(0, top)
    ax.set_ylabel("Litres per station and day\n(average of 7 days)")
    _litres(ax)
    ax.legend(ncol=5, loc="upper center", bbox_to_anchor=(0.5, -0.08))
    _finish(fig, "01_sales_over_time", "Average sales of one station, 2020 to 2026")
    weekly = daily.rolling(7, center=True).mean()
    return {"lowest_week": weekly.min().round().to_dict(), "highest_week": weekly.max().round().to_dict(),
            "lowest_day": weekly.idxmin().dt.strftime("%Y-%m-%d").to_dict(),
            "highest_day": weekly.idxmax().dt.strftime("%Y-%m-%d").to_dict(),
            "average_by_year": {f: s.groupby(s.index.year).mean().round().to_dict() for f, s in daily.items()}}  # fmt: skip


def weekday_and_month(uk):
    normal = normal_days(uk)
    overall = normal.groupby("fuel_type_id", observed=True)["sales"].mean()
    week = _by_fuel(normal, "weekday").loc[WEEKDAYS] / overall
    month = _by_fuel(normal, normal["date"].dt.month) / overall
    for table, labels, name, title in [
        (week, [d[:3] for d in WEEKDAYS], "02_weekday", "Sales by weekday (1.00 = average day)"),
        (month, MONTHS, "03_month", "Sales by month (1.00 = average day)"),
    ]:
        fig, ax = plt.subplots(figsize=(10, 4))
        _pairs(ax, table, labels)
        ax.legend(ncol=2, loc="upper center", bbox_to_anchor=(0.5, -0.08))
        _finish(fig, name, title)
    return {"weekday": week.round(3).to_dict(), "month": month.round(3).to_dict()}


def around_holidays(uk):
    """Bank holidays without Christmas and New Year, against the same weekday of the 4 weeks before."""
    days_off = uk.loc[uk["is_holiday"] & ~uk["is_christmas_new_year"], ["nation", "date"]].drop_duplicates()
    calm = uk[~(uk["is_lockdown"] | uk["is_fuel_panic"] | uk["is_christmas_new_year"])]
    out = {}
    for shift in range(-4, 3):
        near = days_off.assign(date=days_off["date"] + pd.Timedelta(days=shift))
        out[shift] = calm.merge(near, on=["nation", "date"]).groupby("fuel_type_id", observed=True)["vs_weekday"].mean()
    table = pd.DataFrame(out).T
    labels = [f"{-s} days before" if s < -1 else "Day before" if s == -1 else "Holiday" if s == 0
              else "Day after" if s == 1 else f"{s} days after" for s in table.index]  # fmt: skip
    fig, ax = plt.subplots(figsize=(10, 4))
    _pairs(ax, table, labels)
    ax.axhline(1, color=NAVY, linewidth=1)
    ax.legend(ncol=2, loc="upper center", bbox_to_anchor=(0.5, -0.08))
    _finish(fig, "04_holidays", "Around a bank holiday (1.00 = same weekday, 4 weeks before)")
    return table.round(3).to_dict()


def temperature_and_rain(uk):
    calm = uk[uk["date"].dt.year >= 2022]
    calm = calm[~(calm["is_christmas_new_year"] | calm["is_holiday"])]
    bins = [-10, 0, 5, 10, 15, 20, 35]
    names = ["under 0", "0 to 5", "5 to 10", "10 to 15", "15 to 20", "over 20"]
    warm = _by_fuel(calm, pd.cut(calm["temperature_c"], bins, labels=names), "vs_weekday")
    wet = _by_fuel(calm, pd.cut(calm["rain_mm"], [-1, 0, 1, 5, 10, 200],
                                labels=["none", "up to 1", "1 to 5", "5 to 10", "over 10"]), "vs_weekday")  # fmt: skip
    fig, axes = plt.subplots(1, 2, figsize=(12, 4.2), sharey=True)
    for ax, table, label in [(axes[0], warm, "Average temperature of the day (°C)"), (axes[1], wet, "Rain (mm)")]:
        _pairs(ax, table, table.index)
        ax.axhline(1, color=NAVY, linewidth=1)
        ax.set_xlabel(label)
    axes[0].legend(ncol=2, loc="upper center", bbox_to_anchor=(1.0, -0.18))
    _finish(fig, "05_temperature_rain", "Weather and sales (1.00 = same weekday, 4 weeks before)")
    days = calm.drop_duplicates(["date", "region_id"])
    return {"temperature": warm.round(3).to_dict(), "rain": wet.round(3).to_dict(),
            "share_of_days": days["weather"].value_counts(normalize=True).round(3).to_dict()}  # fmt: skip


def price_and_sales(uk):
    monthly = uk.groupby([pd.Grouper(key="date", freq="MS"), "fuel_type_id"], observed=True)[
        ["sales", "price_pence_per_l"]
    ].mean()
    fig, axes = plt.subplots(2, 1, figsize=(11, 6), sharex=True)
    for ax, column, label in [(axes[0], "price_pence_per_l", "Price, pence per litre"),
                              (axes[1], "sales", "Litres per station and day")]:  # fmt: skip
        for fuel, (name, color) in FUELS.items():
            ax.plot(monthly[column].unstack()[fuel], color=color, label=name)
        ax.set_ylabel(label)
        ax.set_ylim(0)
        _litres(ax)
    axes[1].legend(ncol=2, loc="upper center", bbox_to_anchor=(0.5, -0.1))
    _finish(fig, "06_price", "Price and sales, month by month")
    recent = monthly[monthly.index.get_level_values(0) >= "2022-01-01"]
    link = {f: round(float(g["sales"].corr(g["price_pence_per_l"])), 2) for f, g in recent.groupby(level=1, observed=True)}
    price = uk.groupby("fuel_type_id", observed=True)["price_pence_per_l"].agg(["min", "max"]).round(1)
    return {"correlation_monthly_since_2022": link, "price_range": price.T.to_dict()}


def traffic_and_sales(uk, traffic):
    """Both as an index: 1.00 = the same weekday in the first week of February 2020 (base of the traffic file).

    Here the traffic has its own date (the same day): fine to look at the past, forbidden in a forecast.
    """
    britain = _by_fuel(uk[uk["nation"] != "Northern Ireland"], "date")
    base = britain["2020-02-01":"2020-02-07"]
    index = britain / base.set_index(base.index.weekday).reindex(britain.index.weekday).to_numpy()
    index["traffic"] = traffic.set_index("traffic_date")["traffic_all"]
    index = index.dropna()
    weekly = index.resample("W").mean()
    fig, ax = plt.subplots(figsize=(11, 4.5))
    ax.plot(weekly["traffic"], color=NAVY, label="Road traffic", linestyle=(0, (4, 1.5)))
    for fuel, (name, color) in FUELS.items():
        ax.plot(weekly[fuel], color=color, label=f"{name} sales")
    ax.set_ylim(0)
    ax.set_ylabel("1.00 = first week of Feb 2020")
    ax.legend(ncol=3, loc="upper center", bbox_to_anchor=(0.5, -0.08))
    _finish(fig, "07_traffic", "Road traffic and fuel sales in Great Britain, week by week")
    later = weekly["2022":]
    return {"correlation_all": weekly.corr()["traffic"].round(2).to_dict(),
            "correlation_since_2022": later.corr()["traffic"].round(2).to_dict()}  # fmt: skip


def regions(uk):
    table = _by_fuel(uk[uk["date"].dt.year == 2025], "region")
    table = table.loc[table.sum(axis=1).sort_values().index]
    fig, ax = plt.subplots(figsize=(10, 5.5))
    for i, (fuel, (name, color)) in enumerate(FUELS.items()):
        y = np.arange(len(table)) + (0.5 - i) * 0.4
        ax.barh(y, table[fuel], height=0.36, color=color, label=name)
        for a, b in zip(y, table[fuel]):
            ax.text(b + 60, a, f"{b:,.0f}", va="center", fontsize=8, color=NAVY)
    ax.set_yticks(range(len(table)), table.index)
    ax.grid(axis="x")
    ax.grid(visible=False, axis="y")
    ax.xaxis.set_major_formatter(lambda v, _: f"{v:,.0f}")
    ax.set_xlabel("Litres per station and day")
    ax.legend(ncol=2, loc="upper center", bbox_to_anchor=(0.5, -0.12))
    _finish(fig, "08_regions", "Average sales by region, 2025")
    return table.round().to_dict()


def zero_deliveries(uk):
    zero = uk.assign(zero=(uk["deliveries"] == 0) * 100.0)
    region, week = _by_fuel(zero, "region", "zero"), _by_fuel(zero, "weekday", "zero").loc[WEEKDAYS]
    region = region.loc[region.sum(axis=1).sort_values(ascending=False).index]
    fig, axes = plt.subplots(2, 1, figsize=(11, 7))
    _pairs(axes[0], region, [r.replace(" and The ", " and\nThe ").replace("Northern ", "Northern\n") for r in region.index],
           "{:.1f}")  # fmt: skip
    _pairs(axes[1], week, [d[:3] for d in WEEKDAYS], "{:.1f}")
    axes[0].tick_params(axis="x", labelsize=8)
    axes[0].set_title("By region")
    axes[1].set_title("By weekday")
    for ax in axes:
        ax.set_ylabel("% of days")
    axes[1].legend(ncol=2, loc="upper center", bbox_to_anchor=(0.5, -0.12))
    _finish(fig, "09_zero_deliveries", "Days without any delivery in an area")
    return {"rows": int((uk["deliveries"] == 0).sum()), "percent": round(float(zero["zero"].mean()), 2),
            "region": region.round(2).to_dict(), "weekday": week.round(2).to_dict()}  # fmt: skip


def stock_levels(uk):
    daily = _by_fuel(uk, "date", "stock_pct")
    fig, ax = plt.subplots(figsize=(11, 4.2))
    ax.axvspan(*map(pd.Timestamp, PANIC), color="#f3cfae", zorder=0, label="Fuel panic")
    for fuel, (name, color) in FUELS.items():
        ax.plot(daily[fuel].rolling(7, center=True).mean(), color=color, label=name)
    ax.set_ylim(0, 70)
    ax.set_ylabel("Stock, % of a full tank\n(average of 7 days)")
    ax.legend(ncol=3, loc="upper center", bbox_to_anchor=(0.5, -0.08))
    _finish(fig, "10_stock", "Average stock in the tanks")
    return {"lowest_day": daily.idxmin().dt.strftime("%Y-%m-%d").to_dict(), "lowest": daily.min().round(1).to_dict(),
            "average_2025": daily.loc["2025"].mean().round(1).to_dict()}  # fmt: skip


def histogram(uk):
    fig, axes = plt.subplots(1, 2, figsize=(11, 4), sharey=True, sharex=True)
    out = {}
    for ax, (fuel, (name, color)) in zip(axes, FUELS.items()):
        values = uk.loc[uk["fuel_type_id"] == fuel, "vs_28_days"].dropna()
        mean, sd = values.mean(), values.std()
        ax.hist(values, bins=np.arange(0, 2.52, 0.04), density=True, color=color, edgecolor="white", linewidth=0.4)
        x = np.linspace(0, 2.5, 300)
        ax.plot(x, np.exp(-(((x - mean) / sd) ** 2) / 2) / (sd * np.sqrt(2 * np.pi)), color=NAVY, label="Normal curve")
        ax.set_title(name)
        ax.set_xlabel("Sales / average of the 28 days before")
        ax.legend(loc="upper right")
        out[fuel] = {"mean": round(mean, 3), "sd": round(sd, 3), "skew": round(values.skew(), 2),
                     "excess_kurtosis": round(values.kurt(), 2),
                     "within_1_sd_percent": round(float(((values - mean).abs() < sd).mean() * 100), 1),
                     "over_2_5": int((values > 2.5).sum())}  # fmt: skip
    axes[0].set_ylabel("Density")
    _finish(fig, "11_histogram", "How the normalized sales are spread")
    return out


def correlation(uk):
    names = {
        "vs_28_days": "Sales (normalized)", "deliveries": "Deliveries", "stock_pct": "Stock %",
        "temperature_c": "Temperature", "rain_mm": "Rain", "wind_kmh": "Wind", "price_pence_per_l": "Price",
        "traffic_all": "Traffic (last known)", "weekend": "Weekend", "is_holiday": "Holiday",
    }  # fmt: skip
    table = uk.assign(weekend=uk["date"].dt.weekday >= 5)[list(names)].astype("float64").corr().rename(names, axis=0)
    table.columns = list(names.values())
    fig, ax = plt.subplots(figsize=(9, 7.5))
    colors = LinearSegmentedColormap.from_list("venzini", [PETROL, "#f1f1f1", DIESEL])
    image = ax.imshow(table, cmap=colors, vmin=-1, vmax=1)
    for (i, j), v in np.ndenumerate(table.to_numpy()):
        ax.text(j, i, f"{v:.2f}", ha="center", va="center", fontsize=8, color="white" if abs(v) > 0.6 else NAVY)
    ax.set_xticks(range(len(table)), table.columns, rotation=40, ha="right")
    ax.set_yticks(range(len(table)), table.index)
    ax.grid(visible=False)
    fig.colorbar(image, ax=ax, shrink=0.8)
    _finish(fig, "12_correlation", "Correlation between the columns (-1 to +1)")
    return table["Sales (normalized)"].round(2).to_dict()


def same_scale(uk, ecuador):
    """The spread (5% to 95% of the days, and the median) before and after the normalization."""
    size = uk.groupby("place_id", observed=True)["sales"].mean()
    groups = []
    for code, word in [(size.idxmin(), "Smallest UK area"), (size.idxmax(), "Biggest UK area")]:
        part = uk[uk["place_id"] == code]
        for fuel, (name, color) in FUELS.items():
            groups.append((f"{word}, {name.lower()}", part[part["fuel_type_id"] == fuel], color))
    groups.append(("Ecuador, all shops\n(units, not litres)", ecuador, NAVY))
    fig, axes = plt.subplots(1, 2, figsize=(12, 4.2), sharey=True)
    out = {"smallest": size.idxmin(), "biggest": size.idxmax()}
    for ax, column, title in [(axes[0], "sales", "Before"), (axes[1], "vs_28_days", "After")]:
        for y, (label, part, color) in enumerate(reversed(groups)):
            low, middle, high = part[column].quantile([0.05, 0.5, 0.95])
            ax.plot([low, high], [y, y], color=color, linewidth=7, solid_capstyle="round", alpha=0.45)
            ax.plot(middle, y, "o", color=color, markersize=9, markeredgecolor="white")
            ax.annotate(f"{middle:,.0f}" if column == "sales" else f"{middle:.2f}", (middle, y), (0, 9),
                        textcoords="offset points", ha="center", fontsize=8)  # fmt: skip
            out.setdefault(label.split("\n")[0], {})[column] = [round(float(v), 2) for v in (low, middle, high)]
        ax.set_title(title, pad=12)
        ax.set_xlim(0)
        ax.grid(axis="x")
        ax.grid(visible=False, axis="y")
        ax.xaxis.set_major_formatter(lambda v, _, c=column: f"{v:,.0f}" if c == "sales" else f"{v:.1f}")
    axes[0].set_yticks(range(len(groups)), [g[0] for g in reversed(groups)])
    axes[0].set_ylim(-0.6, len(groups) - 0.3)
    axes[0].set_xlabel("Sales per day (dot = median, bar = 5% to 95% of the days)")
    axes[1].set_xlabel("Sales / average of the 28 days before")
    _finish(fig, "13_same_scale", "The normalization puts every place on the same scale")
    return out


def error_by_year(table):
    fig, ax = plt.subplots(figsize=(10, 4))
    _pairs(ax, table[["P95", "DIESEL"]], table.index, "{:.1f}")
    ax.set_ylabel("MAPE, %")
    ax.legend(ncol=2, loc="upper center", bbox_to_anchor=(0.5, -0.08))
    _finish(fig, "14_reference_error", "Error of 'same weekday last week' (lower is better)")
