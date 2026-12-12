// GuWorldTypes.h
// UE5 C++ Architecture & Data-Asset 1:1 Mirror for PROJECT GU WORLD
// Status: Blueprint/Schema Specification for Phase-2 UE5 Migration (Not compiled here due to absence of UE5 SDK)

#pragma once

#include "CoreMinimal.h"
#include "Engine/DataAsset.h"
#include "GuWorldTypes.generated.h"

UENUM(BlueprintType)
enum class EGuLoreSourceTag : uint8
{
    CANON     UMETA(DisplayName = "Canon"),
    INFERRED  UMETA(DisplayName = "Inferred"),
    ADAPTED   UMETA(DisplayName = "Adapted"),
    ORIGINAL  UMETA(DisplayName = "Original")
};

UENUM(BlueprintType)
enum class EAptitudeGrade : uint8
{
    D_Grade        UMETA(DisplayName = "丁等 (20%-39%)"),
    C_Grade        UMETA(DisplayName = "丙等 (40%-59%)"),
    B_Grade        UMETA(DisplayName = "乙等 (60%-79%)"),
    A_Grade        UMETA(DisplayName = "甲等 (80%-99%)"),
    TenExtreme     UMETA(DisplayName = "十绝体 (100%, 爆窍风险)")
};

UENUM(BlueprintType)
enum class ECultivationSubStage : uint8
{
    Initial = 0,
    Middle  = 1,
    Upper   = 2,
    Peak    = 3
};

UENUM(BlueprintType)
enum class EGuPath : uint8
{
    LightMoon, Strength, Refinement, Wisdom, Wood, Food, Transformation, Dark, Wind, Space, Human, Rule
};

UENUM(BlueprintType)
enum class EGuFunctionType : uint8
{
    Attack, Defense, Movement, Scout, Healing, Support, Control, Storage, SpecialEvent
};

USTRUCT(BlueprintType)
struct FGuDefinitionRow
{
    GENERATED_BODY()

    UPROPERTY(EditAnywhere, BlueprintReadOnly) FName GuId;
    UPROPERTY(EditAnywhere, BlueprintReadOnly) FText DisplayName;
    UPROPERTY(EditAnywhere, BlueprintReadOnly) uint8 Rank = 1;
    UPROPERTY(EditAnywhere, BlueprintReadOnly) EGuPath Path = EGuPath::LightMoon;
    UPROPERTY(EditAnywhere, BlueprintReadOnly) EGuFunctionType FunctionType = EGuFunctionType::Attack;
    UPROPERTY(EditAnywhere, BlueprintReadOnly) EGuLoreSourceTag LoreTag = EGuLoreSourceTag::CANON;
    UPROPERTY(EditAnywhere, BlueprintReadOnly) FString CanonReference;
    UPROPERTY(EditAnywhere, BlueprintReadOnly) FName FoodItemId;
    UPROPERTY(EditAnywhere, BlueprintReadOnly) float FeedingIntervalDays = 3.0f;
    UPROPERTY(EditAnywhere, BlueprintReadOnly) float ActivationEssenceCost = 10.0f;
    UPROPERTY(EditAnywhere, BlueprintReadOnly) bool bIsImmortalGu = false;
};

USTRUCT(BlueprintType)
struct FGuInstanceState
{
    GENERATED_BODY()

    UPROPERTY(SaveGame, BlueprintReadWrite) FGuid InstanceId;
    UPROPERTY(SaveGame, BlueprintReadWrite) FName DefinitionId;
    UPROPERTY(SaveGame, BlueprintReadWrite) FName OwnerEntityId;
    UPROPERTY(SaveGame, BlueprintReadWrite) float RefinedProgress = 0.0f; // 100 = refined
    UPROPERTY(SaveGame, BlueprintReadWrite) float Satiety = 100.0f;
    UPROPERTY(SaveGame, BlueprintReadWrite) float Health = 100.0f;
    UPROPERTY(SaveGame, BlueprintReadWrite) bool bIsVitalGu = false;
    UPROPERTY(SaveGame, BlueprintReadWrite) bool bAlive = true;
    UPROPERTY(SaveGame, BlueprintReadWrite) FName LocationTag; // Aperture | Storage | World
};

USTRUCT(BlueprintType)
struct FApertureState
{
    GENERATED_BODY()

    UPROPERTY(SaveGame, BlueprintReadWrite) bool bAwakened = false;
    UPROPERTY(SaveGame, BlueprintReadWrite) uint8 Rank = 0; // 0=Mortal, 1..5
    UPROPERTY(SaveGame, BlueprintReadWrite) ECultivationSubStage SubStage = ECultivationSubStage::Initial;
    UPROPERTY(SaveGame, BlueprintReadWrite) EAptitudeGrade AptitudeGrade = EAptitudeGrade::C_Grade;
    UPROPERTY(SaveGame, BlueprintReadWrite) float AptitudePercent = 44.0f;
    UPROPERTY(SaveGame, BlueprintReadWrite) float CurrentEssence = 0.0f;
    UPROPERTY(SaveGame, BlueprintReadWrite) float WallNurturingProgress = 0.0f; // 0..100
    UPROPERTY(SaveGame, BlueprintReadWrite) float AperturePressure = 0.0f; // Ten Extreme Physique risk
    UPROPERTY(SaveGame, BlueprintReadWrite) FGuid VitalGuId;
};
