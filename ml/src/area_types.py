"""Groups of areas that sell in the same way (notebook 3). Only the years 2022 to 2024."""

import numpy as np
import pandas as pd
from sklearn.cluster import KMeans
from sklearn.decomposition import PCA
from sklearn.metrics import silhouette_score
from sklearn.preprocessing import StandardScaler

from charts import FUELS, MONTHS, WEEKDAYS, normal_days
from models import SEED

YEARS = ("2022-01-01", "2024-12-31")


def describe_areas(uk):
    """One row per area: usual week and usual year of each fuel (1.00 = average day), share of diesel, size."""
    first, last = map(pd.Timestamp, YEARS)
    if not uk["date"].between(first, last).all():
        raise ValueError("Only the days of 2022 to 2024.")
    normal = normal_days(uk)
    average = normal.groupby(["place_id", "fuel_type_id"], observed=True)["sales"].mean().unstack()
    out = {}
    for fuel, (word, _) in FUELS.items():
        one = normal[normal["fuel_type_id"] == fuel]
        for key, labels in ((one["date"].dt.day_of_week, WEEKDAYS), (one["date"].dt.month - 1, MONTHS)):
            usual = one.groupby([one["place_id"], key], observed=True)["sales"].mean().unstack().div(average[fuel], axis=0)
            for number, label in enumerate(labels):
                out[f"{word} {label}"] = usual[number]
    total = average.sum(axis=1)
    out["Diesel share"], out["Size"] = average["DIESEL"] / total, total
    return pd.DataFrame(out)


def standardize(areas):
    """Each column gets an average of 0 and a standard deviation of 1, so no column counts more than another."""
    return StandardScaler().fit_transform(areas)


def _groups(points, count):
    return KMeans(n_clusters=count, n_init=20, random_state=SEED).fit(points)


def try_counts(points, most=10):
    """For 1 to 10 groups: the distance inside the groups (elbow) and the silhouette score."""
    rows = {}
    for count in range(1, most + 1):
        fit = _groups(points, count)
        score = silhouette_score(points, fit.labels_) if count > 1 else np.nan
        rows[count] = {"distance": fit.inertia_, "silhouette": score, "smallest_group": np.bincount(fit.labels_).min()}
    return pd.DataFrame(rows).T.rename_axis("groups")


def make_groups(areas, points, count):
    """The group of each area, 1 = the group with the smallest share of diesel."""
    label = pd.Series(_groups(points, count).labels_, index=areas.index)
    order = areas["Diesel share"].groupby(label).mean().sort_values().index
    return label.map({old: new + 1 for new, old in enumerate(order)}).rename("group")


def flat_map(points):
    """PCA: the two directions in which the areas differ most, and how much of the differences they show."""
    pca = PCA(n_components=2, random_state=SEED)
    return pca.fit_transform(points), pca
