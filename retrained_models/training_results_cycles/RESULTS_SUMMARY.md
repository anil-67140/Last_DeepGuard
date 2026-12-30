# DeepGuard — training results summary

Final model (chosen on validation AP): **XGBoost + AE + IF**  | threshold 0.5811 (best F1 on validation)

## Test-set metrics, all models
```
                        Accuracy  Balanced_Accuracy  Precision  Recall  Specificity      F1      F2  ROC_AUC  AP_PR_AUC     MCC  Cohen_Kappa   Brier  Log_Loss  Precision_at_k
Model                                                                                                                                                                         
Isolation Forest alone    0.4943             0.6156     0.0026  0.7373       0.4939  0.0051  0.0127   0.6252     0.0022  0.0194       0.0016     NaN       NaN          0.0000
Autoencoder alone         0.9940             0.6209     0.0862  0.2465       0.9954  0.1278  0.1797   0.8960     0.0543  0.1433       0.1255     NaN       NaN          0.0712
Unsupervised AE+IF        0.7942             0.7061     0.0053  0.6177       0.7945  0.0105  0.0256   0.7966     0.0044  0.0428       0.0070     NaN       NaN          0.0000
XGBoost (base)            0.9992             0.8235     0.8699  0.6472       0.9998  0.7422  0.6821   0.9926     0.7442  0.7499       0.7418  0.0007    0.0037          0.6923
XGBoost + AE              0.9992             0.8035     0.9054  0.6071       0.9999  0.7268  0.6499   0.9923     0.7367  0.7411       0.7265  0.0007    0.0044          0.6839
XGBoost + IF              0.9992             0.8182     0.8693  0.6366       0.9998  0.7350  0.6726   0.9922     0.7425  0.7435       0.7346  0.0007    0.0037          0.6917
XGBoost + AE + IF         0.9992             0.8138     0.8974  0.6277       0.9999  0.7387  0.6679   0.9920     0.7416  0.7502       0.7383  0.0007    0.0037          0.6895
```
## Confusion counts
```
                          TP      FP    FN       TN      FPR      FNR  Alerts
Model                                                                        
Isolation Forest alone  1325  513168   472   500704  0.50615  0.26266  514493
Autoencoder alone        443    4694  1354  1009178  0.00463  0.75348    5137
Unsupervised AE+IF      1110  208372   687   805500  0.20552  0.38230  209482
XGBoost (base)          1163     174   634  1013698  0.00017  0.35281    1337
XGBoost + AE            1091     114   706  1013758  0.00011  0.39288    1205
XGBoost + IF            1144     172   653  1013700  0.00017  0.36338    1316
XGBoost + AE + IF       1128     129   669  1013743  0.00013  0.37229    1257
```
## Bootstrap 95% CI
```
                         AP_lo  AP_mean   AP_hi   F1_lo  F1_mean   F1_hi  ROC_AUC_lo  ROC_AUC_mean  ROC_AUC_hi
Isolation Forest alone  0.0022   0.0023  0.0023  0.0050   0.0051  0.0053      0.6179        0.6263      0.6355
Autoencoder alone       0.0506   0.0550  0.0619  0.1187   0.1293  0.1386      0.8884        0.8969      0.9053
Unsupervised AE+IF      0.0043   0.0044  0.0046  0.0102   0.0106  0.0110      0.7911        0.7973      0.8046
XGBoost (base)          0.7266   0.7442  0.7705  0.7237   0.7418  0.7631      0.9916        0.9927      0.9935
XGBoost + AE            0.7211   0.7383  0.7618  0.7089   0.7277  0.7490      0.9913        0.9924      0.9933
XGBoost + IF            0.7264   0.7428  0.7701  0.7168   0.7337  0.7541      0.9910        0.9923      0.9932
XGBoost + AE + IF       0.7244   0.7414  0.7687  0.7238   0.7385  0.7598      0.9906        0.9921      0.9933
```
## Operating points (final model)
```
      Operating point  Threshold  Precision  Recall     F1  Alerts   TP    FP  FN
    Best F1 (default)     0.5811     0.8974  0.6277 0.7387    1257 1128   129 669
High precision ≥ 0.90     0.6932     0.9162  0.6027 0.7271    1182 1083    99 714
   High recall ≥ 0.80     0.0084     0.2032  0.8587 0.3286    7594 1543  6051 254
   High recall ≥ 0.90     0.0004     0.0381  0.9382 0.0733   44224 1686 42538 111
```
Notes: fraud is 0.177% of the test period, so Accuracy is not informative — judge AP, ROC-AUC, Precision, Recall, F1, MCC.
